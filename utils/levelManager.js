const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionFlagsBits, MessageType } = require("discord.js");
const { hasActiveServerTag } = require("./serverTagBonus");

const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560"; // Kênh Chat chung mặc định
const FUND_CHANNEL_ID = "1580100895432122428";         // Kênh #💸donate (cấm báo Level Up)
const BOOST_CHANNEL_ID = "1206346357384806470";        // Kênh #🔥boost (cấm báo Level Up)
const INVESTOR_ROLE_ID = "1258567277695995904";        // Role Nhà đầu tư khi boost

const BOOST_EXP_PER_UNIT = 40;
const BOOST_VALID_MS = 30 * 24 * 60 * 60 * 1000; // Hiệu lực 1 lần boost = 30 ngày

// Ưu tiên lưu vào ổ đĩa Volume của Railway (/data) để không bao giờ mất cấp độ khi deploy
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const LEVELS_FILE_PATH = path.join(DATA_DIR, "user_levels.json");

const BOOST_MESSAGE_TYPES = new Set([
    MessageType.GuildBoost,
    MessageType.GuildBoostTier1,
    MessageType.GuildBoostTier2,
    MessageType.GuildBoostTier3
]);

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
            tagContribMsgBuffer: 0,
            voiceMinBuffer: 0,
            tagContribVoiceBuffer: 0,
            activeBoostTimestamps: [],
            processedBoostMsgIds: []
        };
    }
    if (typeof data[userId].tagContribMsgBuffer !== "number") {
        data[userId].tagContribMsgBuffer = 0;
    }
    if (typeof data[userId].tagContribVoiceBuffer !== "number") {
        data[userId].tagContribVoiceBuffer = 0;
    }
    if (!Array.isArray(data[userId].activeBoostTimestamps)) {
        data[userId].activeBoostTimestamps = [];
    }
    if (!Array.isArray(data[userId].processedBoostMsgIds)) {
        data[userId].processedBoostMsgIds = [];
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

function renderProgressBar(currentExp, requiredExp, length = 10) {
    const ratio = Math.min(1, Math.max(0, currentExp / requiredExp));
    const filled = Math.round(ratio * length);
    const empty = length - filled;
    const percent = Math.floor(ratio * 100);
    return `${"🟩".repeat(filled)}${"⬜".repeat(empty)} **${percent}%**`;
}

// Chọn kênh gửi thông báo Level Up (né tuyệt đối kênh #donate và #boost)
async function resolveLevelUpChannel(guild, userId, preferredChannel = null) {
    const blockedChannels = new Set([FUND_CHANNEL_ID, BOOST_CHANNEL_ID]);

    const canSend = (ch) =>
        ch &&
        ch.isTextBased() &&
        !blockedChannels.has(ch.id) &&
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

// Gửi thẻ thông báo lên cấp gọn gàng
async function sendLevelUpAnnouncement(guild, userId, category, oldLevel, newLevel, profile, preferredChannel = null) {
    if (!guild || newLevel <= oldLevel) return;

    const targetChannel = await resolveLevelUpChannel(guild, userId, preferredChannel);
    if (!targetChannel) return;

    const member = await guild.members.fetch(userId).catch(() => null);
    const user = member?.user || await guild.client.users.fetch(userId).catch(() => null);
    if (!user) return;

    const displayName = member?.displayName || user.globalName || user.username;
    const isContrib = category === "contrib";

    const typeLabel = isContrib ? "💎 Cấp độ Cống hiến" : "🌟 Cấp độ Danh vọng";
    const embedColor = isContrib ? "#00B0F4" : "#F1C40F";

    const currentExp = isContrib ? profile.contribExp : profile.fameExp;
    const reqExp = getRequiredExpForNextLevel(newLevel);
    const bar = renderProgressBar(currentExp, reqExp, 8);

    const levelUpEmbed = new EmbedBuilder()
        .setColor(embedColor)
        .setAuthor({
            name: displayName,
            iconURL: user.displayAvatarURL({ dynamic: true })
        })
        .setThumbnail(user.displayAvatarURL({ extension: "png", size: 256 }))
        .setDescription(
            `### 🎉 LEVEL ${oldLevel} ➔ **LEVEL ${newLevel}**\n` +
            `${typeLabel} *(Lv.${newLevel})*:\n` +
            `${bar} (\`${currentExp}/${reqExp} EXP\`)`
        )
        .setFooter({ text: "Gõ /level để xem hồ sơ cấp độ" })
        .setTimestamp();

    await targetChannel.send({
        embeds: [levelUpEmbed]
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

// 1B. Cộng +40 EXP Cống hiến khi thành viên Boost Server (bắt tin nhắn hệ thống trong kênh #🔥boost)
async function handleGuildBoostMessage(message) {
    if (!message.guild || !message.author || message.author.bot) return false;
    if (message.channel.id !== BOOST_CHANNEL_ID) return false;
    if (!BOOST_MESSAGE_TYPES.has(message.type)) return false;

    const userId = message.author.id;
    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);

    if (profile.processedBoostMsgIds.includes(message.id)) return false;
    profile.processedBoostMsgIds.push(message.id);
    if (profile.processedBoostMsgIds.length > 50) {
        profile.processedBoostMsgIds = profile.processedBoostMsgIds.slice(-50);
    }

    const now = Date.now();
    profile.activeBoostTimestamps = profile.activeBoostTimestamps.filter(ts => now - ts < BOOST_VALID_MS);
    profile.activeBoostTimestamps.push(now);

    const oldLevel = profile.contribLevel;
    const updated = recalculateLevel(profile.contribLevel, profile.contribExp + BOOST_EXP_PER_UNIT);
    profile.contribLevel = updated.level;
    profile.contribExp = updated.exp;

    writeLevelData(data);

    if (profile.contribLevel > oldLevel) {
        await sendLevelUpAnnouncement(message.guild, userId, "contrib", oldLevel, profile.contribLevel, profile, null);
    }

    return true;
}

// 1C. Thu hồi EXP Cống hiến nếu người dùng gỡ Boost / mất role Nhà đầu tư trong thời gian còn hiệu lực
async function handleGuildBoostRevoke(oldMember, newMember) {
    if (!newMember?.guild || newMember.user?.bot) return false;

    const hadInvestorRole = oldMember.roles?.cache?.has(INVESTOR_ROLE_ID);
    const hasInvestorRole = newMember.roles?.cache?.has(INVESTOR_ROLE_ID);
    const lostPremium = Boolean(oldMember.premiumSince) && !newMember.premiumSince;

    if (!(hadInvestorRole && !hasInvestorRole) && !lostPremium) {
        return false;
    }

    const userId = newMember.id;
    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);

    const now = Date.now();
    const validBoosts = profile.activeBoostTimestamps.filter(ts => now - ts < BOOST_VALID_MS);

    if (validBoosts.length === 0) {
        profile.activeBoostTimestamps = [];
        writeLevelData(data);
        return false;
    }

    const revokeExp = validBoosts.length * BOOST_EXP_PER_UNIT;
    profile.activeBoostTimestamps = [];

    const updated = recalculateLevel(profile.contribLevel, profile.contribExp - revokeExp);
    profile.contribLevel = updated.level;
    profile.contribExp = updated.exp;

    writeLevelData(data);
    return true;
}

// 2. Cộng EXP Danh vọng & Cống hiến từ Chat
// - Thường: 10 tin nhắn = +1 EXP Danh vọng
// - Đeo Server Tag "𝓝g6": 10 tin nhắn = +2 EXP Danh vọng (gấp đôi) & 30 tin nhắn = +1 EXP Cống hiến
async function trackMessageForFame(message) {
    if (!message.guild || message.author.bot) return;
    if (!message.content && message.attachments.size === 0 && message.stickers.size === 0) return;

    const userId = message.author.id;
    const hasTag = await hasActiveServerTag(message.author, message.guild.id);

    const data = readLevelData();
    const profile = ensureUserLevelProfile(data, userId);

    profile.msgCountBuffer += 1;
    const oldFameLevel = profile.fameLevel;
    const oldContribLevel = profile.contribLevel;

    if (profile.msgCountBuffer >= 10) {
        const blocks = Math.floor(profile.msgCountBuffer / 10);
        profile.msgCountBuffer = profile.msgCountBuffer % 10;

        const fameGain = hasTag ? blocks * 2 : blocks;
        const updatedFame = recalculateLevel(profile.fameLevel, profile.fameExp + fameGain);
        profile.fameLevel = updatedFame.level;
        profile.fameExp = updatedFame.exp;
    }

    if (hasTag) {
        profile.tagContribMsgBuffer += 1;
        if (profile.tagContribMsgBuffer >= 30) {
            const contribGain = Math.floor(profile.tagContribMsgBuffer / 30);
            profile.tagContribMsgBuffer = profile.tagContribMsgBuffer % 30;

            const updatedContrib = recalculateLevel(profile.contribLevel, profile.contribExp + contribGain);
            profile.contribLevel = updatedContrib.level;
            profile.contribExp = updatedContrib.exp;
        }
    }

    writeLevelData(data);

    if (profile.fameLevel > oldFameLevel) {
        await sendLevelUpAnnouncement(message.guild, userId, "fame", oldFameLevel, profile.fameLevel, profile, message.channel);
    }
    if (profile.contribLevel > oldContribLevel) {
        await sendLevelUpAnnouncement(message.guild, userId, "contrib", oldContribLevel, profile.contribLevel, profile, message.channel);
    }
}

// 3. Bộ đếm Voice mỗi phút
// - Thường: 15 phút voice = +1 EXP Danh vọng
// - Đeo Server Tag "𝓝g6": 15 phút voice = +2 EXP Danh vọng & 45 phút voice = +1 EXP Cống hiến
function startVoiceFameTracker(client) {
    setInterval(async () => {
        try {
            const guilds = client.guilds.cache;
            if (guilds.size === 0) return;

            const data = readLevelData();
            let hasChanged = false;
            const levelUpsToAnnounce = [];

            for (const [, guild] of guilds) {
                for (const [, voiceState] of guild.voiceStates.cache) {
                    const member = voiceState.member;
                    if (!member || member.user.bot) continue;
                    if (!voiceState.channelId) continue;
                    if (guild.afkChannelId && voiceState.channelId === guild.afkChannelId) continue;

                    const profile = ensureUserLevelProfile(data, member.id);
                    const hasTag = await hasActiveServerTag(member.user, guild.id);

                    profile.voiceMinBuffer += 1;
                    hasChanged = true;

                    if (profile.voiceMinBuffer >= 15) {
                        const oldFameLevel = profile.fameLevel;
                        const blocks = Math.floor(profile.voiceMinBuffer / 15);
                        profile.voiceMinBuffer = profile.voiceMinBuffer % 15;

                        const gainedFameExp = hasTag ? blocks * 2 : blocks;
                        const updatedFame = recalculateLevel(profile.fameLevel, profile.fameExp + gainedFameExp);
                        profile.fameLevel = updatedFame.level;
                        profile.fameExp = updatedFame.exp;

                        if (profile.fameLevel > oldFameLevel) {
                            levelUpsToAnnounce.push({
                                guild,
                                userId: member.id,
                                category: "fame",
                                oldLevel: oldFameLevel,
                                newLevel: profile.fameLevel,
                                profile: { ...profile },
                                voiceChannel: voiceState.channel
                            });
                        }
                    }

                    // Thưởng thêm +1 EXP Cống hiến mỗi 45 phút treo Voice cho thành viên đeo Server Tag "𝓝g6"
                    if (hasTag) {
                        profile.tagContribVoiceBuffer += 1;
                        if (profile.tagContribVoiceBuffer >= 45) {
                            const oldContribLevel = profile.contribLevel;
                            const contribGain = Math.floor(profile.tagContribVoiceBuffer / 45);
                            profile.tagContribVoiceBuffer = profile.tagContribVoiceBuffer % 45;

                            const updatedContrib = recalculateLevel(profile.contribLevel, profile.contribExp + contribGain);
                            profile.contribLevel = updatedContrib.level;
                            profile.contribExp = updatedContrib.exp;

                            if (profile.contribLevel > oldContribLevel) {
                                levelUpsToAnnounce.push({
                                    guild,
                                    userId: member.id,
                                    category: "contrib",
                                    oldLevel: oldContribLevel,
                                    newLevel: profile.contribLevel,
                                    profile: { ...profile },
                                    voiceChannel: voiceState.channel
                                });
                            }
                        }
                    }
                }
            }

            if (hasChanged) {
                writeLevelData(data);
            }

            for (const item of levelUpsToAnnounce) {
                await sendLevelUpAnnouncement(
                    item.guild,
                    item.userId,
                    item.category,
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
    handleGuildBoostMessage,
    handleGuildBoostRevoke,
    trackMessageForFame,
    startVoiceFameTracker,
    getUserLevelProfile,
    adminEditUserLevel
};