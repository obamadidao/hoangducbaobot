const fs = require("fs");
const { loadData, loadEventsData, formatBirthday } = require("../db");
const { getUserLevelProfile, getRequiredExpForNextLevel } = require("../levelManager");
const {
    GENERAL_CHAT_CHANNEL_ID,
    WELCOME_CHANNEL_ID,
    GOODBYE_CHANNEL_ID,
    FUND_FILE_PATH,
    LEVELS_FILE_PATH,
    MEMBER_LOG_FILE_PATH
} = require("./config");

function formatFullDateTimeVN(timestampMs) {
    const d = new Date(timestampMs + 7 * 60 * 60 * 1000);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const min = String(d.getUTCMinutes()).padStart(2, "0");
    return { dateKey: `${dd}/${mm}/${yyyy}`, timeStr: `${hh}:${min}`, fullStr: `${hh}:${min} ngày ${dd}/${mm}/${yyyy}` };
}

function loadMemberLogs() {
    try {
        if (fs.existsSync(MEMBER_LOG_FILE_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(MEMBER_LOG_FILE_PATH, "utf8"));
            if (Array.isArray(parsed)) return parsed;
        }
    } catch (_) {}
    return [];
}

function recordMemberTraffic(member, type) {
    try {
        if (!member || member.user?.bot) return;
        const now = Date.now();
        const vnTime = formatFullDateTimeVN(now);
        const logs = loadMemberLogs();
        logs.push({
            type,
            userId: member.id,
            username: member.user?.username || "unknown",
            displayName: member.displayName || member.user?.globalName || member.user?.username || member.id,
            timestamp: now,
            dateKey: vnTime.dateKey,
            timeStr: vnTime.timeStr
        });
        fs.writeFileSync(MEMBER_LOG_FILE_PATH, JSON.stringify(logs.slice(-500), null, 2), "utf8");
    } catch (err) {
        console.error("⚠️ Lỗi lưu log ra/vào server:", err);
    }
}

function parseBotTrafficMessage(msg, guild, fallbackType = null) {
    if (!msg.author?.bot) return null;
    const rawText = msg.content || "";
    const embed = msg.embeds?.[0];
    const combined = `${rawText} ${embed?.title || ""} ${embed?.description || ""}`;

    let type = fallbackType;
    if (/chào mừng|thành viên mới|đã đến với server/i.test(combined)) type = "JOIN";
    else if (/chào tạm biệt|hẹn gặp lại/i.test(combined)) type = "LEAVE";
    if (!type) return null;

    let targetName = (embed?.author?.name || "").trim();
    let targetId = "";
    const mentionMatches = [...combined.matchAll(/<@!?(\d+)>/g)];
    if (mentionMatches.length > 0) {
        targetId = mentionMatches[mentionMatches.length - 1][1];
        const member = guild.members.cache.get(targetId);
        if (member) targetName = targetName ? `${member.displayName} (@${targetName})` : member.displayName;
        else if (!targetName) targetName = `ID:${targetId}`;
    }
    if (!targetName) {
        const byeMatch = rawText.match(/chào tạm biệt\s+([^\s!]+)/i);
        if (byeMatch) targetName = byeMatch[1];
    }
    if (!targetName) return null;

    const vnTime = formatFullDateTimeVN(msg.createdTimestamp);
    return { type, userId: targetId, displayName: targetName, timestamp: msg.createdTimestamp, dateKey: vnTime.dateKey, timeStr: vnTime.timeStr };
}

async function buildMemberTrafficContext(guild) {
    const now = Date.now();
    const todayInfo = formatFullDateTimeVN(now);
    const yesterdayInfo = formatFullDateTimeVN(now - 24 * 60 * 60 * 1000);
    const mergedEvents = [];
    const seenKeys = new Set();

    const addEvent = (ev) => {
        if (!ev) return;
        const dedupKey = `${ev.type}_${ev.displayName.toLowerCase()}_${Math.floor(ev.timestamp / 120000)}`;
        if (seenKeys.has(dedupKey)) return;
        seenKeys.add(dedupKey);
        mergedEvents.push(ev);
    };

    for (const item of loadMemberLogs().slice(-60)) {
        addEvent({
            type: item.type,
            userId: item.userId,
            displayName: `${item.displayName}${item.username ? ` (@${item.username})` : ""}`,
            timestamp: item.timestamp,
            dateKey: item.dateKey,
            timeStr: item.timeStr
        });
    }

    const channelsToScan = Array.from(new Set([WELCOME_CHANNEL_ID, GOODBYE_CHANNEL_ID, GENERAL_CHAT_CHANNEL_ID])).filter(Boolean);
    await Promise.all(channelsToScan.map(async (chanId) => {
        const chan = await guild.channels.fetch(chanId).catch(() => null);
        if (!chan || !chan.isTextBased()) return;
        const msgs = await chan.messages.fetch({ limit: 80 }).catch(() => null);
        if (!msgs) return;

        const fallbackType = (chanId === WELCOME_CHANNEL_ID && WELCOME_CHANNEL_ID !== GOODBYE_CHANNEL_ID)
            ? "JOIN"
            : (chanId === GOODBYE_CHANNEL_ID && WELCOME_CHANNEL_ID !== GOODBYE_CHANNEL_ID) ? "LEAVE" : null;

        for (const m of msgs.values()) {
            const parsed = parseBotTrafficMessage(m, guild, fallbackType);
            if (parsed) addEvent(parsed);
        }
    }));

    if (mergedEvents.length === 0) return `[NHẬT KÝ VÀO / OUT SERVER (Giờ hiện tại: ${todayInfo.fullStr})]: Chưa ghi nhận lượt nào.`;

    mergedEvents.sort((a, b) => a.timestamp - b.timestamp);
    const lines = mergedEvents.slice(-65).map(ev => {
        let dayTag = ev.dateKey;
        if (ev.dateKey === todayInfo.dateKey) dayTag = `Hôm nay (${ev.dateKey})`;
        else if (ev.dateKey === yesterdayInfo.dateKey) dayTag = `Hôm qua (${ev.dateKey})`;
        return `- [${dayTag} lúc ${ev.timeStr}] ${ev.displayName}${ev.userId ? ` [ID:${ev.userId}]` : ""} đã ${ev.type === "JOIN" ? "VÀO server" : "OUT server"}`;
    });

    return `[NHẬT KÝ VÀO / OUT SERVER (Giờ hiện tại: ${todayInfo.fullStr})]:\n${lines.join("\n")}`;
}

async function buildFullServerKnowledge(guild, targetUserIds, includeTraffic = false) {
    const sections = [];
    const focusLines = [];

    for (const uid of targetUserIds) {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName || uid;
        const p = getUserLevelProfile(uid);
        focusLines.push(
            `- ${name} (ID:${uid}): Danh vọng Lv.${p.fameLevel} (${p.fameExp}/${getRequiredExpForNextLevel(p.fameLevel)}), ` +
            `Cống hiến Lv.${p.contribLevel} (${p.contribExp}/${getRequiredExpForNextLevel(p.contribLevel)}), Donate: ${(p.totalDonatedVnd || 0).toLocaleString("vi-VN")}đ.`
        );
    }
    if (focusLines.length > 0) sections.push(`[NGƯỜI ĐANG NÓI CHUYỆN / ĐƯỢC NHẮC]:\n${focusLines.join("\n")}`);

    try {
        const profileEntries = Object.entries(loadData());
        if (profileEntries.length > 0) {
            const profileLines = profileEntries.map(([uid, info]) => {
                const discordName = guild.members.cache.get(uid)?.displayName || uid;
                const imgCount = Array.isArray(info.images) ? info.images.length : (info.image ? 1 : 0);
                const bday = (info.day && info.month) ? formatBirthday(info.day, info.month, info.year) : "Chưa rõ";
                return `- ID:${uid} | Nick:${discordName} | Tên:${info.name || "?"} | Quê:${info.location || "?"} | Sở thích:${info.hobbies || "?"} | Sinh nhật:${bday} | Slogan:"${info.slogan || ""}" | Có ${imgCount} ảnh`;
            });
            sections.push(`[HỒ SƠ SẢNH DANH VỌNG]:\n${profileLines.join("\n")}`);
        }
    } catch (_) {}

    try {
        if (fs.existsSync(FUND_FILE_PATH)) {
            const donors = JSON.parse(fs.readFileSync(FUND_FILE_PATH, "utf8")).donors || {};
            const totalFund = Object.values(donors).reduce((s, v) => s + (Number(v) || 0), 0);
            const topDonors = Object.entries(donors).sort(([, a], [, b]) => b - a).slice(0, 5)
                .map(([uid, amt], idx) => `#${idx + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid} - ${Number(amt).toLocaleString("vi-VN")}đ)`);
            sections.push(`[QUỸ & TOP DONATE]: Quỹ ${totalFund.toLocaleString("vi-VN")}đ. Top: ${topDonors.join(", ") || "Trống"}.`);
        }

        if (fs.existsSync(LEVELS_FILE_PATH)) {
            const allLevels = JSON.parse(fs.readFileSync(LEVELS_FILE_PATH, "utf8"));
            const topFame = Object.entries(allLevels).sort(([, a], [, b]) => (b.fameLevel - a.fameLevel) || (b.fameExp - a.fameExp)).slice(0, 5)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.fameLevel})`);
            const topContrib = Object.entries(allLevels).sort(([, a], [, b]) => (b.contribLevel - a.contribLevel) || (b.contribExp - a.contribExp)).slice(0, 5)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.contribLevel})`);
            sections.push(`[BXH LEVEL]: Danh vọng: ${topFame.join(", ")} | Cống hiến: ${topContrib.join(", ")}.`);
        }
    } catch (_) {}

    try {
        const eventList = Object.values(loadEventsData()).map(e => `${e.name} (${e.day}/${e.month})`);
        if (eventList.length > 0) sections.push(`[SỰ KIỆN]: ${eventList.join(", ")}.`);
    } catch (_) {}

    if (includeTraffic) {
        sections.push(await buildMemberTrafficContext(guild));
    }

    return sections.join("\n\n");
}

function isSummaryRequest(rawContent) {
    return /(tóm\s*tắt|có\s*gì\s*hot|hóng\s*biến|tổng\s*hợp|kể\s*lại\s*(?:đoạn|cuộc|chuyện|nãy)|nãy\s*giờ\s*(?:nói|bàn|chuyện)\s*gì|hôm\s*nay\s*(?:có\s*gì|bàn\s*gì|chuyện\s*gì)|lướt\s*qua\s*chat|tóm\s*gọn)/i.test(rawContent);
}

async function buildChannelDigest(message, rawContent) {
    let targetChannel = message.channel;
    const mentionedChannel = message.mentions.channels.first();
    if (mentionedChannel && mentionedChannel.isTextBased()) targetChannel = mentionedChannel;
    else if (/chat\s*chung/i.test(rawContent)) {
        const generalChan = await message.guild.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);
        if (generalChan && generalChan.isTextBased()) targetChannel = generalChan;
    }

    const nowVn = new Date(Date.now() + 7 * 60 * 60 * 1000);
    nowVn.setUTCHours(0, 0, 0, 0);
    const startOfTodayMs = nowVn.getTime() - 7 * 60 * 60 * 1000;

    const todayMessages = [];
    let beforeId = undefined;
    let reachedYesterday = false;

    for (let page = 0; page < 8; page++) {
        const batch = await targetChannel.messages.fetch({ limit: 100, ...(beforeId ? { before: beforeId } : {}) }).catch(() => null);
        if (!batch || batch.size === 0) break;

        for (const msg of batch.values()) {
            if (msg.createdTimestamp < startOfTodayMs) { reachedYesterday = true; break; }
            if (msg.id !== message.id && !msg.system && msg.author.id !== message.client.user.id) {
                const hasMedia = msg.attachments.size > 0 || msg.stickers.size > 0;
                const hasText = msg.content && !msg.content.startsWith("/");
                if (hasText || hasMedia) todayMessages.push(msg);
            }
        }
        if (reachedYesterday || batch.size < 100) break;
        beforeId = batch.last().id;
    }

    if (todayMessages.length === 0) return { channelName: targetChannel.name, totalCount: 0, transcript: "(Hôm nay kênh này chưa có ai nhắn gì)" };

    todayMessages.reverse();
    const selected = todayMessages.length > 280 ? [...todayMessages.slice(0, 70), ...todayMessages.slice(-210)] : todayMessages;
    const lines = selected.map(m => {
        const timeStr = formatFullDateTimeVN(m.createdTimestamp).timeStr;
        const name = m.member?.displayName || m.author.globalName || m.author.username;
        const cleanText = (m.content || "")
            .replace(/<@!?(\d+)>/g, (_, uid) => `@${message.guild.members.cache.get(uid)?.displayName || "ai_đó"}`)
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 140);
        const mediaTag = (m.attachments.size > 0 || m.stickers.size > 0) ? " [gửi ảnh/meme]" : "";
        return `[${timeStr}] ${name}: ${cleanText}${mediaTag}`.trim();
    }).filter(l => l.length > 9);

    return { channelName: targetChannel.name, totalCount: todayMessages.length, transcript: lines.join("\n") };
}

module.exports = {
    recordMemberTraffic,
    buildFullServerKnowledge,
    isSummaryRequest,
    buildChannelDigest
};