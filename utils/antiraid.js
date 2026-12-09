const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");
const path = require("path");
const fs = require("fs");

// ==========================================
// CẤU HÌNH KÊNH & THÔNG SỐ BẢO MẬT
// ==========================================
const TRAP_CHANNEL_ID = "1572544015713177731";          // Kênh bẫy anti-raid (không xóa tin nhắn tại đây)
const HALL_OF_SHAME_CHANNEL_ID = "1580082510136737923";  // Kênh bảng-fong-thần
const ADMIN_LOG_CHANNEL_ID = "1206506495076732929";      // Kênh log chi tiết cho Admin
const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560";   // Kênh chat chung

const crossChannelSpamTracker = new Map();
const currentlyBanning = new Set();

const SPAM_WINDOW_MS = 10000;               // Khung thời gian theo dõi 10 giây
const SPAM_CROSS_CHANNEL_THRESHOLD = 3;     // Spam nội dung giống nhau ở 3 kênh khác nhau
const SPAM_SAME_CHANNEL_THRESHOLD = 5;      // Spam nội dung giống nhau 5 lần cùng 1 kênh
const SINGLE_MSG_MENTION_THRESHOLD = 12;    // Tối đa 12 tag trong 1 tin nhắn
const WINDOW_MENTION_THRESHOLD = 15;        // Tối đa 15 lượt tag cộng dồn trong 10 giây
const CLEANUP_WINDOW_MS = 10 * 60 * 1000;   // Quét xóa tin nhắn 10 phút gần nhất

// Cấu hình gom nhóm thông báo chống trôi kênh khi bị Raid
const BATCH_WINDOW_MS = 3500;               // Chờ 3.5s để gom các acc bị ban liên tiếp thành 1 thông báo
const MAX_BATCH_SIZE = 20;                  // Tối đa 20 acc/1 thông báo tổng hợp (tránh vượt 4096 ký tự Embed)
const RAID_WAVE_WINDOW_MS = 15000;          // Cửa sổ 15s đo cường độ raid
const RAID_WAVE_THRESHOLD = 3;              // >= 3 acc bị ban trong 15s => Kích hoạt chế độ Raid Alert

const guildBanBatches = new Map();          // Lưu hàng đợi gom thông báo theo từng server
const recentBanTimestamps = new Map();      // Đo tần suất ban để nhận diện đợt Raid lớn

const STATS_FILE_PATH = path.join(__dirname, "..", "antiraid.json");

// Đọc và tăng bộ đếm tổng số người bị ban (lưu vĩnh viễn ra file JSON)
function getAndIncrementBanCount() {
    let stats = { totalBanned: 0 };
    try {
        if (fs.existsSync(STATS_FILE_PATH)) {
            const raw = fs.readFileSync(STATS_FILE_PATH, "utf8");
            stats = JSON.parse(raw);
        }
    } catch (err) {
        console.error("⚠️ Không thể đọc antiraid.json, khởi tạo lại bộ đếm:", err);
    }

    stats.totalBanned = (Number(stats.totalBanned) || 0) + 1;

    try {
        fs.writeFileSync(STATS_FILE_PATH, JSON.stringify(stats, null, 2), "utf8");
    } catch (err) {
        console.error("❌ Lỗi khi lưu antiraid.json:", err);
    }

    return stats.totalBanned;
}

// Kiểm tra xem server có đang trong đợt tấn công Raid cường độ cao không
function recordAndCheckRaidWave(guildId) {
    const now = Date.now();
    const list = (recentBanTimestamps.get(guildId) || []).filter(t => now - t < RAID_WAVE_WINDOW_MS);
    list.push(now);
    recentBanTimestamps.set(guildId, list);
    return list.length >= RAID_WAVE_THRESHOLD;
}

// Tự động chuyển ID thô thành Tên hiển thị rõ ràng cho Admin Log
async function cleanMentionText(guild, text) {
    if (!text) return "[Chỉ gửi tệp đính kèm / sticker / hình ảnh]";
    let cleaned = text;

    const userMatches = text.match(/<@!?(\d+)>/g);
    if (userMatches) {
        for (const match of userMatches) {
            const id = match.replace(/[<@!>]/g, "");
            const user = guild.client.users.cache.get(id) || await guild.client.users.fetch(id).catch(() => null);
            cleaned = cleaned.split(match).join(user ? `@${user.username}` : `@User_${id}`);
        }
    }

    const roleMatches = text.match(/<@&(\d+)>/g);
    if (roleMatches) {
        for (const match of roleMatches) {
            const id = match.replace(/[<@&>]/g, "");
            const role = guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null);
            cleaned = cleaned.split(match).join(role ? `@${role.name}` : `@Role_${id}`);
        }
    }

    const channelMatches = text.match(/<#(\d+)>/g);
    if (channelMatches) {
        for (const match of channelMatches) {
            const id = match.replace(/[<#>]/g, "");
            const channel = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
            cleaned = cleaned.split(match).join(channel ? `#${channel.name}` : `#Channel_${id}`);
        }
    }

    return cleaned;
}

// Quét xóa tin nhắn trong 10 phút qua ở TẤT CẢ các kênh khác (trừ kênh bẫy anti-raid)
async function deleteUserMessagesInOtherChannels(guild, userId, excludedChannelId) {
    const cutoffTime = Date.now() - CLEANUP_WINDOW_MS;
    const textChannels = guild.channels.cache.filter(
        ch => ch.isTextBased() && ch.id !== excludedChannelId && ch.viewable
    );

    const tasks = textChannels.map(async (channel) => {
        try {
            const recentMessages = await channel.messages.fetch({ limit: 30 }).catch(() => null);
            if (!recentMessages) return;

            const userMessages = recentMessages.filter(
                m => m.author.id === userId && m.createdTimestamp >= cutoffTime
            );
            if (userMessages.size === 0) return;

            if (userMessages.size > 1) {
                await channel.bulkDelete(userMessages, true).catch(() => null);
            } else {
                await userMessages.first().delete().catch(() => null);
            }
        } catch (_) {
            // Bỏ qua nếu kênh không có quyền xóa
        }
    });

    await Promise.allSettled(tasks);
}

// Đưa thông tin đối tượng bị ban vào hàng đợi để gửi thông báo thông minh (Đơn lẻ hoặc Gom nhóm)
function queueBanNotification(guild, record) {
    const guildId = guild.id;
    let batchState = guildBanBatches.get(guildId);

    if (!batchState) {
        batchState = { items: [], timer: null };
        guildBanBatches.set(guildId, batchState);
    }

    batchState.items.push(record);

    // Nếu đã gom đủ 20 người trong 1 đợt thì xả thông báo ngay lập tức để tránh tràn ký tự
    if (batchState.items.length >= MAX_BATCH_SIZE) {
        if (batchState.timer) clearTimeout(batchState.timer);
        guildBanBatches.delete(guildId);
        flushBanNotifications(guild, batchState.items).catch(err => console.error("❌ Lỗi flush batch:", err));
        return;
    }

    // Đặt hẹn giờ 3.5 giây để chờ gom thêm nếu có raid liên tục
    if (!batchState.timer) {
        batchState.timer = setTimeout(() => {
            const current = guildBanBatches.get(guildId);
            guildBanBatches.delete(guildId);
            if (current && current.items.length > 0) {
                flushBanNotifications(guild, current.items).catch(err => console.error("❌ Lỗi flush batch:", err));
            }
        }, BATCH_WINDOW_MS);
    }
}

// Xuất thông báo ra 3 kênh (Tự động chọn giao diện Đơn lẻ hoặc Tổng hợp chống trôi kênh)
async function flushBanNotifications(guild, items) {
    if (!items || items.length === 0) return;

    const isBatch = items.length > 1;
    const isUnderHeavyRaid = isBatch || items.some(i => i.isRaidWave);

    const hallOfShameChannel = await guild.channels.fetch(HALL_OF_SHAME_CHANNEL_ID).catch(() => null);
    const logChannel = await guild.channels.fetch(ADMIN_LOG_CHANNEL_ID).catch(() => null);
    const generalChatChannel = await guild.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);

    // ==========================================
    // TRƯỜNG HỢP 1: VI PHẠM ĐƠN LẺ (1 NGƯỜI)
    // ==========================================
    if (!isBatch) {
        const item = items[0];

        if (hallOfShameChannel) {
            const shameEmbed = new EmbedBuilder()
                .setColor("#ED4245")
                .setTitle(`📜 BẢNG PHONG THẦN — ĐỐI TƯỢNG THỨ #${item.banNumber}`)
                .setDescription(
                    `# **${item.displayName}**\n` +
                    `👤 **Tài khoản:** \`${item.tag}\` (<@${item.userId}>)\n` +
                    `🆔 **ID:** \`${item.userId}\`\n` +
                    `🚨 **Lý do xử lý:** ${item.publicReason}\n` +
                    `⚖️ **Trạng thái:** Đã trục xuất vĩnh viễn khỏi máy chủ`
                )
                .setImage(item.largeAvatarUrl)
                .setFooter({ text: `Hệ thống An ninh Tự động • Tổng số đã xử lý: #${item.banNumber}` })
                .setTimestamp();

            await hallOfShameChannel.send({ embeds: [shameEmbed] }).catch(() => null);
        }

        if (logChannel) {
            const alertEmbed = new EmbedBuilder()
                .setColor("#ED4245")
                .setTitle(`🛡️ AN NINH: ĐÃ BAN TÀI KHOẢN PHÁ HOẠI (#${item.banNumber})`)
                .setThumbnail(item.thumbAvatarUrl)
                .addFields(
                    { name: "👤 Đối tượng:", value: `**${item.tag}** (<@${item.userId}>)\nID: \`${item.userId}\``, inline: true },
                    { name: "🚨 Lý do kỹ thuật:", value: `\`${item.adminReason}\``, inline: true },
                    { name: "📍 Kênh kích hoạt:", value: `<#${item.channelId}>`, inline: true },
                    { name: "📝 Nội dung bị chặn:", value: `\`\`\`${item.cleanedContent.slice(0, 500)}\`\`\``, inline: false }
                )
                .setFooter({
                    text: item.isTrapChannel
                        ? "Giữ nguyên tin nhắn tại kênh bẫy • Đã xóa tin nhắn 10 phút qua ở các kênh khác"
                        : "Tự động xóa 100% tin nhắn trong 10 phút qua"
                })
                .setTimestamp();

            if (item.spamImage) alertEmbed.setImage(item.spamImage);
            await logChannel.send({ embeds: [alertEmbed] }).catch(() => null);
        }

        if (generalChatChannel && !isUnderHeavyRaid) {
            const bonkGifPath = path.join(__dirname, "..", "assets", "images", "bonk.gif");
            const bonkEmbed = new EmbedBuilder()
                .setColor("#ED4245")
                .setTitle("NGÔNG CUỒNG?")
                .setDescription(`Quá bướng!! Thầy ở đây mà dám làm loạn à **<@${item.userId}>** (${item.tag}).\nPhệt ngay 1 chày vào mặt! 💥\n\n🫵 **Cái tội:** *${item.publicReason}*`)
                .setImage("attachment://bonk.gif")
                .setTimestamp();

            await generalChatChannel.send({
                embeds: [bonkEmbed],
                files: [{ attachment: bonkGifPath, name: "bonk.gif" }]
            }).catch(() => null);
        }
        return;
    }

    // ==========================================
    // TRƯỜNG HỢP 2: ĐỢT RAID NHIỀU NGƯỜI (GOM 1 TIN NHẮN DUY NHẤT)
    // ==========================================
    const firstNum = items[0].banNumber;
    const lastNum = items[items.length - 1].banNumber;

    // 1. Bảng Phong Thần: Gom thành 1 sớ tổng hợp
    if (hallOfShameChannel) {
        const lines = items.map(
            it => `• **#${it.banNumber}** — **${it.displayName}** (\`${it.tag}\` | \`${it.userId}\`) — *${it.publicReason}*`
        );

        const batchShameEmbed = new EmbedBuilder()
            .setColor("#ED4245")
            .setTitle(`🚨 BẢNG PHONG THẦN — ĐỢT TRUY QUÉT RAID (#${firstNum} → #${lastNum})`)
            .setDescription(
                `Hệ thống vừa chặn đứng đợt tấn công gồm **${items.length} tài khoản** và trục xuất vĩnh viễn:\n\n` +
                lines.join("\n").slice(0, 3800)
            )
            .setFooter({ text: `Chế độ Chống Trôi Kênh Tự Động • Tổng số đã xử lý: #${lastNum}` })
            .setTimestamp();

        await hallOfShameChannel.send({ embeds: [batchShameEmbed] }).catch(() => null);
    }

    // 2. Log Admin: Gom chi tiết kỹ thuật vào 1 thẻ duy nhất
    if (logChannel) {
        const sampleContent = items[0].cleanedContent.slice(0, 300);
        const detailLines = items.map(
            it => `\`#${it.banNumber}\` **${it.tag}** (\`${it.userId}\`) • <#${it.channelId}> • \`${it.adminReason}\``
        );

        const batchLogEmbed = new EmbedBuilder()
            .setColor("#ED4245")
            .setTitle(`🛡️ BÁO CÁO CHẶN RAID HÀNG LOẠT: ${items.length} TÀI KHOẢN (#${firstNum} → #${lastNum})`)
            .setDescription(detailLines.join("\n").slice(0, 3500))
            .addFields({
                name: "📝 Mẫu nội dung tấn công bị chặn:",
                value: `\`\`\`${sampleContent}\`\`\``
            })
            .setFooter({ text: "Đã gom thông báo tự động để tránh làm trôi kênh Admin • Dọn sạch tin nhắn 10 phút qua" })
            .setTimestamp();

        await logChannel.send({ embeds: [batchLogEmbed] }).catch(() => null);
    }

    // 3. Kênh Chat chung: Chỉ gửi 1 cảnh báo gọn nhẹ (không xả GIF làm trôi chat member)
    if (generalChatChannel) {
        const raidAlertEmbed = new EmbedBuilder()
            .setColor("#ED4245")
            .setTitle("🛡️ HỆ THỐNG AN NINH ĐÃ KÍCH HOẠT LÁ CHẮN")
            .setDescription(
                `Phát hiện đợt tấn công spam/raid! Bot đã tự động trục xuất vĩnh viễn **${items.length} tài khoản** phá hoại và dọn sạch tin nhắn rác.\n` +
                `📜 Danh sách chi tiết được niêm yết tại <#${HALL_OF_SHAME_CHANNEL_ID}>.`
            )
            .setTimestamp();

        await generalChatChannel.send({ embeds: [raidAlertEmbed] }).catch(() => null);
    }
}

async function handleAntiRaid(message, client, HOANG_DE_ROLE_ID) {
    if (!message.guild || message.author.bot) return false;

    const userId = message.author.id;
    const guild = message.guild;

    // Bỏ qua Admin & Hoàng Đế
    const isWhitelisted = message.member && (
        message.member.permissions.has(PermissionFlagsBits.Administrator) ||
        message.member.roles.cache.has(HOANG_DE_ROLE_ID)
    );
    if (isWhitelisted) return false;

    const isTrapChannel = message.channel.id === TRAP_CHANNEL_ID;
    const now = Date.now();
    const textSig = message.content ? message.content.trim().toLowerCase() : "";
    const attachSig = message.attachments.map(a => a.name + "_" + a.size).join(",");
    const messageSignature = `${textSig}||${attachSig}`;

    let shouldTriggerBan = false;
    let adminReason = "";
    let publicReason = "";
    let identicalSpams = [];

    if (isTrapChannel) {
        // Bất kỳ tin nhắn nào trong kênh bẫy đều kích hoạt ban ngay lập tức
        shouldTriggerBan = true;
        adminReason = `Nhắn tin vào kênh bẫy (<#${TRAP_CHANNEL_ID}>)`;
        publicReason = "Xâm nhập khu vực cấm (Kênh bẫy an ninh)";
    } else {
        if (!message.content && message.attachments.size === 0) return false;

        const containsDiscordInvite = /(discord\.(gg|io|me|li)|discordapp\.com\/invite)\/[a-zA-Z0-9]+/i.test(textSig);
        const mentionCount = message.mentions.users.size + message.mentions.roles.size;
        const canMentionEveryone = message.member?.permissions.has(PermissionFlagsBits.MentionEveryone) ?? false;
        const hasEveryoneMention = message.mentions.everyone && !canMentionEveryone;

        if (messageSignature.length <= 5 && !containsDiscordInvite && mentionCount === 0 && !hasEveryoneMention) {
            return false;
        }

        if (!crossChannelSpamTracker.has(userId)) crossChannelSpamTracker.set(userId, []);

        let userRecords = crossChannelSpamTracker.get(userId);
        userRecords = userRecords.filter(rec => now - rec.timestamp < SPAM_WINDOW_MS);

        userRecords.push({
            messageId: message.id,
            channelId: message.channel.id,
            signature: messageSignature,
            mentionCount,
            hasEveryoneMention,
            timestamp: now
        });
        crossChannelSpamTracker.set(userId, userRecords);

        identicalSpams = userRecords.filter(rec => rec.signature === messageSignature);
        const uniqueChannels = new Set(identicalSpams.map(rec => rec.channelId));
        const totalMentionsInWindow = userRecords.reduce((sum, rec) => sum + rec.mentionCount, 0);
        const everyoneSpamCount = userRecords.filter(rec => rec.hasEveryoneMention).length;

        const isCrossChannelSpam = uniqueChannels.size >= SPAM_CROSS_CHANNEL_THRESHOLD;
        const isSameChannelSpam = identicalSpams.length >= SPAM_SAME_CHANNEL_THRESHOLD;
        const isIllegalInvite = containsDiscordInvite && userRecords.length >= 2;
        const isMassMention =
            mentionCount >= SINGLE_MSG_MENTION_THRESHOLD ||
            totalMentionsInWindow >= WINDOW_MENTION_THRESHOLD ||
            everyoneSpamCount >= 2 ||
            (hasEveryoneMention && containsDiscordInvite);

        if (isCrossChannelSpam || isSameChannelSpam || isIllegalInvite || isMassMention) {
            shouldTriggerBan = true;
            publicReason = "Phát tán tin nhắn rác / Vi phạm quy tắc an ninh";

            if (isCrossChannelSpam) adminReason = `Spam nhiều ${uniqueChannels.size} kênh`;
            else if (isSameChannelSpam) adminReason = `Spam ${identicalSpams.length} lần liên tục`;
            else if (isIllegalInvite) adminReason = "Gửi Link Server khác";
            else if (isMassMention) adminReason = `Spam Tag hàng loạt (${mentionCount} tag/tin, ${totalMentionsInWindow} tag/10s)`;
        }
    }

    if (!shouldTriggerBan) return false;

    if (currentlyBanning.has(userId)) return true;
    currentlyBanning.add(userId);

    const memberToBan = message.member || await guild.members.fetch(userId).catch(() => null);

    if (memberToBan && memberToBan.bannable) {
        try {
            // 1. Thực thi lệnh BAN ngay lập tức (không chờ gửi thông báo)
            if (isTrapChannel) {
                await memberToBan.ban({
                    deleteMessageSeconds: 0,
                    reason: `🛡️ AntiRaid Trap: ${adminReason}`
                });
                // Chạy dọn dẹp các kênh khác bất đồng bộ để không nghẽn luồng ban
                deleteUserMessagesInOtherChannels(guild, userId, TRAP_CHANNEL_ID).catch(() => null);
            } else {
                for (const rec of identicalSpams) {
                    if (rec.channelId === TRAP_CHANNEL_ID) continue;
                    const targetChan = await guild.channels.fetch(rec.channelId).catch(() => null);
                    if (targetChan && targetChan.isTextBased()) {
                        const targetMsg = await targetChan.messages.fetch(rec.messageId).catch(() => null);
                        if (targetMsg) await targetMsg.delete().catch(() => null);
                    }
                }

                await memberToBan.ban({
                    deleteMessageSeconds: 10 * 60,
                    reason: `🛡️ AntiRaid: ${adminReason}`
                });
            }

            // 2. Ghi nhận số thứ tự và đẩy vào hàng đợi thông báo thông minh
            const banNumber = getAndIncrementBanCount();
            const isRaidWave = recordAndCheckRaidWave(guild.id);
            const cleanedContent = await cleanMentionText(guild, message.content);

            queueBanNotification(guild, {
                banNumber,
                userId,
                tag: message.author.tag,
                displayName: message.author.globalName || message.author.username,
                largeAvatarUrl: message.author.displayAvatarURL({ extension: "png", size: 1024 }),
                thumbAvatarUrl: message.author.displayAvatarURL({ dynamic: true }),
                adminReason,
                publicReason,
                channelId: message.channel.id,
                cleanedContent,
                spamImage: message.attachments.first()?.url || null,
                isTrapChannel,
                isRaidWave
            });
        } catch (err) {
            console.error("❌ Lỗi AntiRaid Ban:", err);
        } finally {
            currentlyBanning.delete(userId);
            crossChannelSpamTracker.delete(userId);
        }
        return true;
    } else {
        currentlyBanning.delete(userId);
    }

    return false;
}

module.exports = { handleAntiRaid };