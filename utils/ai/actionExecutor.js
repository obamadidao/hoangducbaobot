const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { loadData } = require("../db");
const { PROFILE_STORAGE_ID, BOSS_ID, HOANG_DE_ROLE_ID } = require("./config");
const { applyServerTheme } = require("./themeManager");

const voiceLockMap = new Map();

function handleVoiceLockEnforcement(oldState, newState) {
    const member = newState.member;
    if (!member || !newState.channelId) return;
    const expireAt = voiceLockMap.get(member.id);
    if (!expireAt) return;
    if (Date.now() >= expireAt) { voiceLockMap.delete(member.id); return; }
    member.voice.disconnect("Bị Hoàng Đế cấm vào voice tạm thời").catch(() => {});
}

// Danh sách công cụ thông minh (Function Declarations) gửi cho Gemini
function getGeminiToolDeclarations(isHoangDe) {
    const baseTools = [
        {
            name: "show_user_avatar",
            description: "Hiển thị avatar Discord của một thành viên (hoặc của chính người hỏi) kèm nút mở trên trình duyệt.",
            parameters: {
                type: "OBJECT",
                properties: {
                    user_id: { type: "STRING", description: "Discord User ID dạng số của người cần xem avatar." }
                },
                required: ["user_id"]
            }
        },
        {
            name: "show_server_avatar",
            description: "Hiển thị avatar (icon) của máy chủ / server hiện tại kèm nút mở trên trình duyệt.",
            parameters: { type: "OBJECT", properties: {} }
        },
        {
            name: "send_profile_photo",
            description: "Gửi ảnh thật cá nhân của một thành viên đã lưu trong hồ sơ Sảnh Danh Vọng.",
            parameters: {
                type: "OBJECT",
                properties: {
                    user_id: { type: "STRING", description: "Discord User ID dạng số của người cần lấy ảnh profile." }
                },
                required: ["user_id"]
            }
        }
    ];

    if (isHoangDe) {
        baseTools.push(
            {
                name: "change_server_theme",
                description: "Đổi chủ đề trang trí icon và font chữ cho toàn bộ kênh chat/voice trong server (không đổi danh mục), hoặc khôi phục về chủ đề default/mặc định.",
                parameters: {
                    type: "OBJECT",
                    properties: {
                        theme_name: {
                            type: "STRING",
                            description: "Tên chủ đề muốn đổi (ví dụ: 'Giáng sinh', 'Tết Nguyên Đán', 'Halloween', 'Trung thu', 'Mùa hè', hoặc 'default' nếu muốn trả về mặc định)."
                        },
                        font_style: {
                            type: "STRING",
                            enum: ["default", "small_caps", "bold_sans", "monospace"],
                            description: "Kiểu font chữ áp dụng cho tên kênh nếu người dùng yêu cầu đổi font (mặc định là 'default')."
                        },
                        custom_notes: {
                            type: "STRING",
                            description: "Ghi chú tùy biến thêm từ người dùng (ví dụ: icon cụ thể muốn dùng)."
                        }
                    },
                    required: ["theme_name"]
                }
            },
            {
                name: "moderate_member",
                description: "Thực thi lệnh quản trị của Hoàng Đế/Đại ca: khóa mõm (timeout), mở mõm, đuổi/cấm vào voice, mở khóa voice, kick, ban, hoặc gỡ ban thành viên.",
                parameters: {
                    type: "OBJECT",
                    properties: {
                        action: {
                            type: "STRING",
                            enum: ["TIMEOUT", "UNTIMEOUT", "VOICE_KICK", "VOICE_UNLOCK", "KICK", "BAN", "UNBAN"],
                            description: "Loại hành động quản trị."
                        },
                        user_id: { type: "STRING", description: "Discord User ID mục tiêu." },
                        minutes: { type: "INTEGER", description: "Số phút áp dụng (0 nếu không giới hạn thời gian hoặc mở khóa)." },
                        reason: { type: "STRING", description: "Lý do ngắn gọn." }
                    },
                    required: ["action", "user_id"]
                }
            }
        );
    }

    return baseTools;
}

async function refreshSingleDiscordUrl(url) {
    if (!url || (!url.includes("cdn.discordapp.com/attachments/") && !url.includes("media.discordapp.net/attachments/"))) return url;
    const normalized = url.replace("media.discordapp.net/attachments/", "cdn.discordapp.com/attachments/");
    try {
        const res = await fetch("https://discord.com/api/v10/attachments/refresh-urls", {
            method: "POST",
            headers: { "Authorization": `Bot ${process.env.TOKEN}`, "Content-Type": "application/json" },
            body: JSON.stringify({ attachment_urls: [normalized] })
        });
        if (res.ok) return (await res.json())?.refreshed_urls?.[0]?.refreshed || url;
    } catch (_) {}
    return url;
}

async function fetchUserProfilePhoto(guild, userId) {
    try {
        const p = loadData()[userId];
        const rawUrl = p ? ((Array.isArray(p.images) && p.images[0]) ? p.images[0] : p.image) : null;
        if (rawUrl) return await refreshSingleDiscordUrl(rawUrl);
    } catch (_) {}

    try {
        const storageChan = await guild.channels.fetch(PROFILE_STORAGE_ID).catch(() => null);
        if (storageChan?.isTextBased()) {
            const msgs = await storageChan.messages.fetch({ limit: 100 }).catch(() => null);
            const found = msgs?.find(m => m.content.includes(`ID: ${userId}`) && m.attachments.size > 0);
            if (found) return found.attachments.first().url;
        }
    } catch (_) {}
    return null;
}

function buildAvatarCard(titleName, avatarUrl) {
    const embed = new EmbedBuilder().setTitle(titleName).setColor(0x2B2D31).setImage(avatarUrl);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel("Open avatar in browser").setStyle(ButtonStyle.Link).setURL(avatarUrl)
    );
    return { embeds: [embed], components: [row] };
}

async function executeModerateAction(guild, args, executorMember) {
    const action = (args.action || "").toUpperCase();
    const targetId = String(args.user_id || "").replace(/\D/g, "");
    const minutes = Math.max(0, Number(args.minutes) || 0);
    const reason = (args.reason || "Lệnh từ Hoàng Đế").trim();

    if (!targetId) return "❌ Không xác định được ID người cần xử lý.";
    if (targetId === BOSS_ID || targetId === guild.client.user.id) return "⚠️ Không thể thực hiện lệnh này lên Đại ca hoặc bot.";

    if (action === "UNBAN") {
        const unbanned = await guild.members.unban(targetId, `Gỡ ban bởi ${executorMember.user.tag}`).catch(() => null);
        return unbanned ? `✅ Đã gỡ ban cho **${unbanned.tag || targetId}**.` : `❌ Không tìm thấy \`${targetId}\` trong danh sách bị ban.`;
    }

    const targetMember = await guild.members.fetch(targetId).catch(() => null);
    if (!targetMember) return `❌ Không tìm thấy thành viên <@${targetId}> trong server.`;
    if (targetMember.roles.cache.has(HOANG_DE_ROLE_ID) && executorMember.id !== BOSS_ID) {
        return `⚠️ Không thể xử lý người cùng mang role Hoàng Đế.`;
    }

    try {
        if (action === "TIMEOUT") {
            const applyMinutes = minutes > 0 ? Math.min(minutes, 40320) : 40320;
            await targetMember.timeout(applyMinutes * 60 * 1000, `${reason} (bởi ${executorMember.user.tag})`);
            return `✅ Đã khóa mõm **${targetMember.displayName}** (${minutes > 0 ? `${applyMinutes} phút` : "vĩnh viễn (28 ngày tối đa)"}).`;
        }
        if (action === "UNTIMEOUT") {
            await targetMember.timeout(null, `Gỡ cấm chat bởi ${executorMember.user.tag}`);
            return `✅ Đã mở khóa mõm cho **${targetMember.displayName}**.`;
        }
        if (action === "VOICE_KICK") {
            if (minutes > 0) voiceLockMap.set(targetId, Date.now() + minutes * 60 * 1000);
            if (targetMember.voice?.channel) {
                await targetMember.voice.disconnect(`${reason} (bởi ${executorMember.user.tag})`);
                return minutes > 0
                    ? `✅ Đã đá **${targetMember.displayName}** khỏi voice và cấm vào lại trong **${minutes} phút**.`
                    : `✅ Đã đá **${targetMember.displayName}** khỏi phòng voice.`;
            }
            return minutes > 0 ? `✅ Đã khóa quyền vào voice của **${targetMember.displayName}** trong **${minutes} phút**.` : `ℹ️ **${targetMember.displayName}** hiện không ở trong voice.`;
        }
        if (action === "VOICE_UNLOCK") {
            voiceLockMap.delete(targetId);
            return `✅ Đã mở khóa voice cho **${targetMember.displayName}**.`;
        }
        if (action === "KICK") {
            await targetMember.kick(`${reason} (bởi ${executorMember.user.tag})`);
            return `✅ Đã kick **${targetMember.displayName}** khỏi server.`;
        }
        if (action === "BAN") {
            await targetMember.ban({ deleteMessageSeconds: 3600, reason: `${reason} (bởi ${executorMember.user.tag})` });
            return `✅ Đã ban vĩnh viễn **${targetMember.displayName}** khỏi server.`;
        }
    } catch (_) {
        return `❌ Bot thiếu quyền hoặc role của **${targetMember.displayName}** cao hơn bot.`;
    }
    return null;
}

async function executeFunctionCalls(functionCalls, { guild, channel, executorMember, isHoangDe, isBoss }) {
    const result = { extraText: "", avatarCard: null, photoUrl: null };

    for (const call of functionCalls) {
        const args = call.args || {};

        if (call.name === "show_server_avatar") {
            const iconUrl = guild.iconURL({ size: 1024, forceStatic: false });
            if (iconUrl) result.avatarCard = buildAvatarCard(guild.name, iconUrl);
            else result.extraText = isBoss ? "server mình chưa đặt avatar đại ca ơi" : "server chưa đặt avatar";
        }

        if (call.name === "show_user_avatar") {
            const uid = String(args.user_id || "").replace(/\D/g, "");
            const member = await guild.members.fetch(uid).catch(() => null);
            const user = member?.user || await guild.client.users.fetch(uid).catch(() => null);
            if (member || user) {
                const avatarUrl = (member || user).displayAvatarURL({ size: 1024, forceStatic: false });
                const titleName = user?.username || member?.displayName || uid;
                result.avatarCard = buildAvatarCard(titleName, avatarUrl);
            } else {
                result.extraText = isBoss ? "em không tìm thấy avatar người này đại ca ơi" : "không tìm thấy avatar người này";
            }
        }

        if (call.name === "send_profile_photo") {
            const uid = String(args.user_id || "").replace(/\D/g, "");
            const photoUrl = await fetchUserProfilePhoto(guild, uid);
            if (photoUrl) result.photoUrl = photoUrl;
            else result.extraText = isBoss ? "bạn này chưa up ảnh đại ca ơi" : "chưa có ảnh trong sảnh danh vọng";
        }

        if (call.name === "change_server_theme" && isHoangDe) {
            const themeStatus = await applyServerTheme({
                guild,
                themeName: args.theme_name || "default",
                fontStyle: args.font_style || "default",
                customNotes: args.custom_notes || "",
                reportChannel: channel
            });
            if (themeStatus) result.extraText = result.extraText ? `${result.extraText}\n${themeStatus}` : themeStatus;
        }

        if (call.name === "moderate_member" && isHoangDe) {
            const modMsg = await executeModerateAction(guild, args, executorMember);
            if (modMsg) result.extraText = result.extraText ? `${result.extraText}\n${modMsg}` : modMsg;
        }
    }

    return result;
}

module.exports = {
    handleVoiceLockEnforcement,
    getGeminiToolDeclarations,
    executeFunctionCalls
};