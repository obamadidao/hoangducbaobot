const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560"; // Kênh Chat chung mặc định
const FUND_CHANNEL_ID = "THAY_ID_KENH_QR_VAO_DAY";    // Điền ID kênh QR để bot né kênh này khi báo Level Up

const LEVELS_FILE_PATH = path.join(__dirname, "..", "user_levels.json");

function readLevelData() {
    try {
        if (fs.existsSync(LEVELS_FILE_PATH)) {
            return JSON.parse(fs.readFileSync(LEVELS_FILE_PATH, "utf8"));
        }
    } catch (err) {
        console.error("⚠️ Lỗi đọc user_levels.json:", err);
    }
    return {};
}

function writeLevelData(data) {
    try {
        fs.writeFileSync(LEVELS_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
        console.error("❌ Lỗi ghi user_levels.json:", err);
    }
}

// Lv 1 -> 2: 10 | Lv 2 -> 3: 15 | Lv 3 -> 4: 20 ...
function getRequiredExpForNextLevel(level) {
    const safeLevel = Math.max(1, Number(level) || 1);
    return 10 + (safeLevel - 1) * 5;
}

function ensureUserLevelProfile(data, userId) {
    if (!data[userId]) {
        data[userId] = {
            contribLevel: 1,
            contribExp: 0,
            totalDonatedVnd: 0,
            fameLevel: 1,
            fameExp: 0,
            msgCountBuffer: 0,
            voiceMinBuffer: 0
        };
    }
    return data[userId];
}

function recalculateLevel(currentLevel, currentExp) {
    let level = Math.max(1, Number(currentLevel) || 1);
    let exp = Number(currentExp) || 0;

    while (exp >= getRequiredExpForNextLevel(level)) {
        exp -= getRequiredExpForNextLevel(level);
        level += 1;
    }

    while (exp < 0 && level > 1) {
        level -= 1;
        exp += getRequiredExpForNextLevel(level);
    }
    if (exp < 0) exp = 0;

    return { level, exp };
}

function renderProgressBar(currentExp, requiredExp, length = 12) {
    const ratio = Math.min(1, Math.max(0, currentExp / requiredExp));
    const filled = Math.round(ratio * length);
    const empty = length - filled;
    const percent = Math.floor(ratio * 100);
    return `${"🟩".repeat(filled)}${"⬜".repeat(empty)} **${percent}%**`;
}

// Chọn kênh gửi thông báo Level Up (kênh đang nhắn / kênh text của room Voice đang ngồi / Chat chung)
async function resolveLevelUpChannel(guild, userId, preferredChannel = null) {
    const canSend = (ch) =>
        ch &&
        ch.isTextBased() &&
        ch.id !== FUND_CHANNEL_ID &&
        ch.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages);

    if (canSend(preferredChannel)) {
        return preferredChannel;
    }

    const member = await guild.members.fetch(userId).catch(() => null);
    if (member?.voice?.channel && canSend(member.voice.channel)) {
        return member.voice.channel;
    }

    const generalChan = await guild.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);
    if (canSend(generalChan)) {
        return generalChan;
    }

    return null;
}

// Gửi thẻ chúc mừng khi thực sự lên cấp
async function sendLevelUpAnnouncement(guild, userId, category, oldLevel, newLevel, profile, preferredChannel = null) {
    if (!guild || newLevel <= oldLevel) return;

    const targetChannel = await resolveLevelUpChannel(guild, userId, preferredChannel);
    if (!targetChannel) return;

    const member = await guild.members.fetch(userId).catch(() => null);
    const user = member?.user || await guild.client.users.fetch(userId).catch(() => null);
    if (!user) return;

    const displayName = member?.displayName || user.globalName || user.username;
    const isContrib = category === "contrib";

    const typeTitle = isContrib ? "CẤP ĐỘ CỐNG HIẾN" : "CẤP ĐỘ DANH VỌNG";
    const badgeIcon = isContrib ? "💎" : "🌟";
    const embedColor = isContrib ? "#00B0F4" : "#F1C40F";

    const currentExp = isContrib ? profile.contribExp : profile.fameExp;
    const reqExp = getRequiredExpForNextLevel(newLevel);
    const bar = renderProgressBar(currentExp, reqExp, 10);

    const levelUpEmbed = new EmbedBuilder()
        .setColor(embedColor)
        .setAuthor({
            name: `${typeTitle} • LEVEL UP!`,
            iconURL: user.displayAvatarURL({ dynamic: true })
        })
        .setThumbnail(user.displayAvatarURL({ extension: "png", size: 256 }))
        .setDescription(
            `### ${badgeIcon} LEVEL ${oldLevel}  ➔  **LEVEL ${newLevel}**\n` +
            `Chúc mừng **${displayName}** đã thăng hạng **${typeTitle}**!\n\n` +
            `📊 **Tiến trình cấp tiếp theo (Lv.${newLevel + 1}):**\n` +
            `${bar} (\`${currentExp}/${reqExp} EXP\`)`
        )
        .setFooter({ text: "Gõ /level để xem hồ sơ cấp độ cá nhân" })
        .setTimestamp();

    await targetChannel.send({
        content: `🎉 **| <@${userId}>** đã lên **${typeTitle} Level ${newLevel}**!`,
        embeds: [levelUpEmbed],
        allowedMentions: { users: [userId] }
    }).catch(err => console.error("❌ Lỗi gửi thông báo Level Up:", err));
}

// 1. Cộng EXP Cống hiến từ Donate (1.000đ = +1 EXP)
async function addContributionFromDonate(guild, userId, amountVnd) {
    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);

    const gainedExp = Math.floor(Number(amountVnd) / 1000);
    profile.totalDonatedVnd += Number(amountVnd) || 0;

    const oldLevel = profile.contribLevel;
    const updated = recalculateLevel(profile.contribLevel, profile.contribExp + gainedExp);
    profile.contribLevel = updated.level;
    profile.contribExp = updated.exp;

    writeLevelData(data);

    if (profile.contribLevel > oldLevel && guild) {
        await sendLevelUpAnnouncement(guild, userId, "contrib", oldLevel, profile.contribLevel, profile, null);
    }

    return {
        gainedExp,
        oldLevel,
        newLevel: profile.contribLevel,
        leveledUp: profile.contribLevel > oldLevel,
        profile
    };
}

// 2. Cộng EXP Danh vọng từ Chat (10 tin nhắn ở mọi kênh = +1 EXP)
async function trackMessageForFame(message) {
    if (!message.guild || message.author.bot) return;
    if (!message.content && message.attachments.size === 0 && message.stickers.size === 0) return;

    const userId = message.author.id;
    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);

    profile.msgCountBuffer += 1;
    const oldLevel = profile.fameLevel;

    if (profile.msgCountBuffer >= 10) {
        const gainedExp = Math.floor(profile.msgCountBuffer / 10);
        profile.msgCountBuffer = profile.msgCountBuffer % 10;

        const updated = recalculateLevel(profile.fameLevel, profile.fameExp + gainedExp);
        profile.fameLevel = updated.level;
        profile.fameExp = updated.exp;
    }

    writeLevelData(data);

    if (profile.fameLevel > oldLevel) {
        await sendLevelUpAnnouncement(message.guild, userId, "fame", oldLevel, profile.fameLevel, profile, message.channel);
    }
}

// 3. Bộ đếm Voice mỗi phút (15 phút voice = +1 EXP)
function startVoiceFameTracker(client) {
    setInterval(async () => {
        try {
            const guilds = client.guilds.cache;
            if (guilds.size === 0) return;

            const data = readLevelData();
            let hasChanged = false;
            const levelUpsToAnnounce = [];

            for (const [, guild] of guilds) {
                guild.voiceStates.cache.forEach(voiceState => {
                    const member = voiceState.member;
                    if (!member || member.user.bot) return;
                    if (!voiceState.channelId) return;
                    if (guild.afkChannelId && voiceState.channelId === guild.afkChannelId) return;

                    const profile = ensureUserLevelProfile(data, member.id);
                    profile.voiceMinBuffer += 1;
                    hasChanged = true;

                    if (profile.voiceMinBuffer >= 15) {
                        const oldLevel = profile.fameLevel;
                        const gainedExp = Math.floor(profile.voiceMinBuffer / 15);
                        profile.voiceMinBuffer = profile.voiceMinBuffer % 15;

                        const updated = recalculateLevel(profile.fameLevel, profile.fameExp + gainedExp);
                        profile.fameLevel = updated.level;
                        profile.fameExp = updated.exp;

                        if (profile.fameLevel > oldLevel) {
                            levelUpsToAnnounce.push({
                                guild,
                                userId: member.id,
                                oldLevel,
                                newLevel: profile.fameLevel,
                                profile: { ...profile },
                                voiceChannel: voiceState.channel
                            });
                        }
                    }
                });
            }

            if (hasChanged) {
                writeLevelData(data);
            }

            for (const item of levelUpsToAnnounce) {
                await sendLevelUpAnnouncement(
                    item.guild,
                    item.userId,
                    "fame",
                    item.oldLevel,
                    item.newLevel,
                    item.profile,
                    item.voiceChannel
                );
            }
        } catch (err) {
            console.error("❌ Lỗi bộ đếm Voice EXP:", err);
        }
    }, 60 * 1000);
}

// 4. Lấy hồ sơ & hàm chỉnh sửa dành cho Admin
function getUserLevelProfile(userId) {
    const data = readLevelData();
    return ensureUserLevelProfile(data, userId);
}

async function adminEditUserLevel(guild, userId, category, action, value) {
    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);
    const numVal = Number(value) || 0;

    const oldLevel = category === "contrib" ? profile.contribLevel : profile.fameLevel;

    if (category === "contrib") {
        if (action === "set_level") {
            profile.contribLevel = Math.max(1, Math.floor(numVal));
            profile.contribExp = 0;
        } else if (action === "add_level") {
            profile.contribLevel = Math.max(1, profile.contribLevel + Math.floor(numVal));
        } else if (action === "set_exp") {
            const res = recalculateLevel(profile.contribLevel, Math.max(0, Math.floor(numVal)));
            profile.contribLevel = res.level;
            profile.contribExp = res.exp;
        } else if (action === "add_exp") {
            const res = recalculateLevel(profile.contribLevel, profile.contribExp + Math.floor(numVal));
            profile.contribLevel = res.level;
            profile.contribExp = res.exp;
        }
    } else if (category === "fame") {
        if (action === "set_level") {
            profile.fameLevel = Math.max(1, Math.floor(numVal));
            profile.fameExp = 0;
        } else if (action === "add_level") {
            profile.fameLevel = Math.max(1, profile.fameLevel + Math.floor(numVal));
        } else if (action === "set_exp") {
            const res = recalculateLevel(profile.fameLevel, Math.max(0, Math.floor(numVal)));
            profile.fameLevel = res.level;
            profile.fameExp = res.exp;
        } else if (action === "add_exp") {
            const res = recalculateLevel(profile.fameLevel, profile.fameExp + Math.floor(numVal));
            profile.fameLevel = res.level;
            profile.fameExp = res.exp;
        }
    }

    writeLevelData(data);

    const newLevel = category === "contrib" ? profile.contribLevel : profile.fameLevel;
    if (newLevel > oldLevel && guild) {
        await sendLevelUpAnnouncement(guild, userId, category, oldLevel, newLevel, profile, null);
    }

    return profile;
}

module.exports = {
    getRequiredExpForNextLevel,
    renderProgressBar,
    addContributionFromDonate,
    trackMessageForFame,
    startVoiceFameTracker,
    getUserLevelProfile,
    adminEditUserLevel
};