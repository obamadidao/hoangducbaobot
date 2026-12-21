const fs = require("fs");
const { MEMORY_CHANNEL_ID, SLANG_FILE_PATH } = require("./config");

let longTermMemories = [];
let globalRecentChat = [];
let isMemoryLoaded = false;

const DEFAULT_SLANGS = ["phệt", "leng ka leng keng", "chưa được khôn"];

const AMBIENT_VIBES = [
    "khịa nhẹ 1 câu tỉnh bơ đúng trọng tâm tin nhắn vừa rồi",
    "buông 1 câu hỏi ngược ngắn gọn gây lú cho người nhắn",
    "nhận xét phũ phàng nhưng hài hước kiểu bạn thân cùng server",
    "đổ thêm dầu vào lửa 1 cách tinh tế bằng 3-6 từ",
    "hóng hớt ngơ ngác kiểu 'ủa rồi liên quan gì'",
    "bắt bẻ đúng 1 chi tiết sơ hở trong câu của người nhắn",
    "chốt hạ 1 câu triết lý Gen Z ngắn gọn, lạnh lùng",
    "đồng tình bất ngờ nhưng theo kiểu nửa đùa nửa thật",
    "cà khịa nhẹ bằng 1 từ lóng tự nhiên của server nếu hợp cảnh",
    "buông 1 câu cảm thán cụt ngủn đúng chất dân Discord"
];

function loadSlangStats() {
    try {
        if (fs.existsSync(SLANG_FILE_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(SLANG_FILE_PATH, "utf8"));
            return {
                counts: parsed.counts || {},
                userVibes: parsed.userVibes || {},
                nextAmbientAllowedAt: Number(parsed.nextAmbientAllowedAt) || 0,
                recentAmbientReplies: Array.isArray(parsed.recentAmbientReplies) ? parsed.recentAmbientReplies : []
            };
        }
    } catch (_) {}
    return { counts: {}, userVibes: {}, nextAmbientAllowedAt: 0, recentAmbientReplies: [] };
}

function saveSlangStats(stats) {
    try {
        fs.writeFileSync(SLANG_FILE_PATH, JSON.stringify(stats, null, 2), "utf8");
    } catch (_) {}
}

function scheduleNextAmbientTime(replyText) {
    const stats = loadSlangStats();
    const randomDelayMs = (12 + Math.random() * 48) * 60 * 60 * 1000;
    stats.nextAmbientAllowedAt = Date.now() + Math.round(randomDelayMs);

    if (replyText) {
        stats.recentAmbientReplies.push(replyText.trim());
        if (stats.recentAmbientReplies.length > 8) {
            stats.recentAmbientReplies = stats.recentAmbientReplies.slice(-8);
        }
    }
    saveSlangStats(stats);
}

async function syncMemoriesFromChannel(client) {
    try {
        const channel = await client.channels.fetch(MEMORY_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) {
            isMemoryLoaded = true;
            return;
        }
        const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
        if (!messages) {
            isMemoryLoaded = true;
            return;
        }
        longTermMemories = Array.from(messages.values())
            .reverse()
            .map(m => m.content.trim())
            .filter(text => text.length > 0);
        isMemoryLoaded = true;
        console.log(`🧠 Đã nạp ${longTermMemories.length} mục trí nhớ từ #${channel.name}`);
    } catch (err) {
        isMemoryLoaded = true;
        console.error("⚠️ Lỗi nạp trí nhớ:", err);
    }
}

async function saveNewMemory(client, noteText) {
    try {
        const cleanNote = noteText.trim().slice(0, 1500);
        if (!cleanNote) return false;
        const channel = await client.channels.fetch(MEMORY_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return false;

        await channel.send(cleanNote);
        longTermMemories.push(cleanNote);
        if (longTermMemories.length > 180) longTermMemories = longTermMemories.slice(-180);
        return true;
    } catch (err) {
        console.error("❌ Lỗi ghi kênh kho lưu trữ:", err);
        return false;
    }
}

function pushMemoryCache(text) {
    if (text) longTermMemories.push(text);
}

function getMemoriesText(limit = 65) {
    return longTermMemories.length > 0 ? longTermMemories.slice(-limit).join("\n") : "(Trống)";
}

function isMemoriesReady() {
    return isMemoryLoaded;
}

function observeServerCulture(message) {
    if (!message.content || message.content.startsWith("/")) return;
    const text = message.content.replace(/<@!?\d+>/g, "").trim();
    if (text.length < 2 || text.length > 200) return;

    const senderName = message.member?.displayName || message.author.username;
    globalRecentChat.push(`[#${message.channel.name}] ${senderName}: ${text.slice(0, 120)}`);
    if (globalRecentChat.length > 24) globalRecentChat = globalRecentChat.slice(-24);

    const lower = text.toLowerCase();
    const stats = loadSlangStats();
    let changed = false;

    for (const slang of DEFAULT_SLANGS) {
        if (lower.includes(slang)) {
            stats.counts[slang] = (stats.counts[slang] || 0) + 1;
            changed = true;
        }
    }

    if (text.split(/\s+/).length <= 4 && !text.includes("http") && !text.includes("?")) {
        const cleanPhrase = lower.replace(/[.,!?~]+$/g, "").trim();
        if (cleanPhrase.length >= 4 && cleanPhrase.length <= 28) {
            stats.counts[cleanPhrase] = (stats.counts[cleanPhrase] || 0) + 1;
            changed = true;
        }
    }

    if (!stats.userVibes[message.author.id]) stats.userVibes[message.author.id] = [];
    if (Math.random() < 0.25) {
        stats.userVibes[message.author.id].push(text.slice(0, 60));
        if (stats.userVibes[message.author.id].length > 5) {
            stats.userVibes[message.author.id] = stats.userVibes[message.author.id].slice(-5);
        }
        changed = true;
    }

    if (changed) saveSlangStats(stats);
}

function getLearnedSlangSummary(targetUserId) {
    const stats = loadSlangStats();
    const popularPhrases = Object.entries(stats.counts || {})
        .filter(([phrase, count]) => DEFAULT_SLANGS.includes(phrase) || count >= 3)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 12)
        .map(([phrase]) => `"${phrase}"`);

    const allSlangs = Array.from(new Set([...DEFAULT_SLANGS.map(s => `"${s}"`), ...popularPhrases]));
    const userSamples = stats.userVibes?.[targetUserId] || [];

    return {
        slangList: allSlangs.join(", "),
        userVibeSamples: userSamples.length > 0 ? userSamples.join(" | ") : "Chưa rõ",
        recentAmbientReplies: stats.recentAmbientReplies || [],
        crossChannelContext: globalRecentChat.length > 0 ? globalRecentChat.slice(-12).join("\n") : "(Trống)"
    };
}

function extractAdminNicknameRule(rawContent, isHoangDe) {
    if (!isHoangDe || rawContent.includes("?")) return null;
    const match = rawContent.match(/^(?:từ\s*(?:nay|giờ)\s*)?(?:hãy\s*)?(?:gọi\s*(?:tao|tôi|anh|chị|mình)\s*là|xưng\s*hô\s*(?:với\s*(?:tao|tôi))?\s*là)\s*["“]?([^"”\n]{1,40})["”]?\s*(?:nhé|nha|đi|nhá)?[.!]?$/i);
    return match?.[1]?.trim() || null;
}

function extractTrainingContent(rawContent) {
    const modIntentCheck = /(khóa\s*mõm|cấm\s*chat|cấm\s*ngôn|mở\s*mõm|gỡ\s*cấm|timeout|unban|gỡ\s*ban|đuổi.*voice|sút.*voice|đá.*voice|cấm.*voice|kick|tiễn.*ra\s*đảo)/i;
    if (modIntentCheck.test(rawContent)) return null;

    const quotedMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:data|dữ\s*liệu|thông\s*tin|này|giúp|cho|là)?\s*[:\-]?\s*["“]([\s\S]+?)["”]\s*$/i);
    if (quotedMatch?.[1]?.trim()) return quotedMatch[1].trim();

    const prefixMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:là|data|dữ\s*liệu|thông\s*tin\s*này|giúp|cho|nhé|đi|câu\s*này)?\s*[:\-]?\s*([\s\S]+)$/i);
    if (prefixMatch?.[1]?.trim().length >= 4 && !prefixMatch[1].includes("?")) return prefixMatch[1].trim();

    const suffixMatch = rawContent.match(/^([\s\S]+?)\s*(?:lưu\s*(?:thông\s*tin\s*này|data|này)?\s*(?:vào|lại)?\s*(?:đi|nhé|giúp)?|ghi\s*nhớ\s*(?:vào|lại)?\s*(?:đi|nhé)?)\s*[.!]?$/i);
    if (suffixMatch?.[1]?.trim().length >= 4 && !suffixMatch[1].includes("?")) return suffixMatch[1].trim();

    return null;
}

module.exports = {
    AMBIENT_VIBES,
    loadSlangStats,
    scheduleNextAmbientTime,
    syncMemoriesFromChannel,
    saveNewMemory,
    pushMemoryCache,
    getMemoriesText,
    isMemoriesReady,
    observeServerCulture,
    getLearnedSlangSummary,
    extractAdminNicknameRule,
    extractTrainingContent
};