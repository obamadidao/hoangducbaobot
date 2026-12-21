const fs = require("fs");
const path = require("path");
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { loadData, loadEventsData, formatBirthday } = require("./db");
const { getUserLevelProfile, getRequiredExpForNextLevel } = require("./levelManager");

// ==========================================
// CẤU HÌNH ID KÊNH, ROLE & ĐẠI CA
// ==========================================
const TRAINING_CHANNEL_ID = "1206324618517020732";     // Kênh training (#spam-lệnh-setting) -> hiện xác nhận lưu
const MEMORY_CHANNEL_ID = "1581430224048885942";       // Kênh kho lưu trữ dữ liệu (#luu-tai-nguyen-chat-bot)
const PROFILE_STORAGE_ID = "1517795059121262612";      // Kênh lưu ảnh profile
const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560"; // Kênh Chat chung (có Carl-bot chào)
const WELCOME_CHANNEL_ID = "1365188548147548220";      // Kênh #.welcome (Mimu chào vào)
const GOODBYE_CHANNEL_ID = "1365188548147548220";      // ⚠️ Thay bằng ID kênh #.goodbye nếu khác ID trên
const BOSS_ID = "678183931274854410";                  // Đại ca

const HOANG_DE_ROLE_ID = "1206317832674086944";        // Role Hoàng Đế (Admin tối cao)
const MY_NU_ROLE_ID = "1206357280937873489";           // Role @Mỹ nữ -> xưng tớ - cậu
const NAM_NHAN_ROLE_ID = "1206358143202885683";        // Role @Nam nhân -> xưng thầy - trò

const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const FUND_FILE_PATH = path.join(DATA_DIR, "server_fund.json");
const LEVELS_FILE_PATH = path.join(DATA_DIR, "user_levels.json");
const SLANG_FILE_PATH = path.join(DATA_DIR, "server_slang.json");
const MEMBER_LOG_FILE_PATH = path.join(DATA_DIR, "member_logs.json");

let longTermMemories = [];
let globalRecentChat = [];
let isMemoryLoaded = false;
let cachedFastModel = null;
const userCooldowns = new Map();
const voiceLockMap = new Map();

const DEFAULT_SLANGS = [
    "phệt",
    "leng ka leng keng",
    "chưa được khôn"
];

// 10 góc tiếp cận ngẫu nhiên để bot không bao giờ lặp văn mẫu khi tự hóng chuyện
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
    const minHours = 12;
    const maxHours = 60;
    const randomDelayMs = (minHours + Math.random() * (maxHours - minHours)) * 60 * 60 * 1000;
    stats.nextAmbientAllowedAt = Date.now() + Math.round(randomDelayMs);

    if (replyText) {
        stats.recentAmbientReplies.push(replyText.trim());
        if (stats.recentAmbientReplies.length > 8) {
            stats.recentAmbientReplies = stats.recentAmbientReplies.slice(-8);
        }
    }
    saveSlangStats(stats);
}

// ==========================================
// 0. GHI NHẬN & KHAI THÁC LỊCH SỬ VÀO / OUT TỪ MIMU, CARL-BOT & LOG
// ==========================================
function formatFullDateTimeVN(timestampMs) {
    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const d = new Date(timestampMs + VN_OFFSET_MS);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const min = String(d.getUTCMinutes()).padStart(2, "0");
    return {
        dateKey: `${dd}/${mm}/${yyyy}`,
        timeStr: `${hh}:${min}`,
        fullStr: `${hh}:${min} ngày ${dd}/${mm}/${yyyy}`
    };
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

        const trimmed = logs.length > 500 ? logs.slice(-500) : logs;
        fs.writeFileSync(MEMBER_LOG_FILE_PATH, JSON.stringify(trimmed, null, 2), "utf8");
    } catch (err) {
        console.error("⚠️ Lỗi lưu log ra/vào server:", err);
    }
}

function parseBotTrafficMessage(msg, guild, fallbackType = null) {
    if (!msg.author?.bot) return null;

    const rawText = msg.content || "";
    const embed = msg.embeds?.[0];
    const embedAuthor = embed?.author?.name || "";
    const embedTitle = embed?.title || "";
    const embedDesc = embed?.description || "";
    const combined = `${rawText} ${embedTitle} ${embedDesc}`;

    let type = fallbackType;
    if (/chào mừng|thành viên mới|đã đến với server/i.test(combined)) type = "JOIN";
    else if (/chào tạm biệt|hẹn gặp lại/i.test(combined)) type = "LEAVE";

    if (!type) return null;

    let targetName = embedAuthor.trim();
    let targetId = "";
    const mentionMatches = [...combined.matchAll(/<@!?(\d+)>/g)];
    if (mentionMatches.length > 0) {
        targetId = mentionMatches[mentionMatches.length - 1][1];
        const member = guild.members.cache.get(targetId);
        if (member) {
            targetName = targetName
                ? `${member.displayName} (@${targetName})`
                : member.displayName;
        } else if (!targetName) {
            targetName = `ID:${targetId}`;
        }
    }

    if (!targetName) {
        const byeMatch = rawText.match(/chào tạm biệt\s+([^\s!]+)/i);
        if (byeMatch) targetName = byeMatch[1];
    }

    if (!targetName) return null;

    const vnTime = formatFullDateTimeVN(msg.createdTimestamp);
    return {
        type,
        userId: targetId,
        displayName: targetName,
        timestamp: msg.createdTimestamp,
        dateKey: vnTime.dateKey,
        timeStr: vnTime.timeStr
    };
}

async function buildMemberTrafficContext(guild) {
    const now = Date.now();
    const todayInfo = formatFullDateTimeVN(now);
    const yesterdayInfo = formatFullDateTimeVN(now - 24 * 60 * 60 * 1000);

    const mergedEvents = [];
    const seenKeys = new Set();

    const addEvent = (ev) => {
        if (!ev) return;
        const bucket = Math.floor(ev.timestamp / 120000);
        const dedupKey = `${ev.type}_${ev.displayName.toLowerCase()}_${bucket}`;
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

    const channelsToScan = Array.from(new Set([
        WELCOME_CHANNEL_ID,
        GOODBYE_CHANNEL_ID,
        GENERAL_CHAT_CHANNEL_ID
    ])).filter(Boolean);

    await Promise.all(channelsToScan.map(async (chanId) => {
        const chan = await guild.channels.fetch(chanId).catch(() => null);
        if (!chan || !chan.isTextBased()) return;

        const msgs = await chan.messages.fetch({ limit: 80 }).catch(() => null);
        if (!msgs) return;

        const fallbackType = (chanId === WELCOME_CHANNEL_ID && WELCOME_CHANNEL_ID !== GOODBYE_CHANNEL_ID)
            ? "JOIN"
            : (chanId === GOODBYE_CHANNEL_ID && WELCOME_CHANNEL_ID !== GOODBYE_CHANNEL_ID)
                ? "LEAVE"
                : null;

        for (const m of msgs.values()) {
            const parsed = parseBotTrafficMessage(m, guild, fallbackType);
            if (parsed) addEvent(parsed);
        }
    }));

    if (mergedEvents.length === 0) {
        return `[NHẬT KÝ VÀO / OUT SERVER (Giờ hiện tại: ${todayInfo.fullStr})]: Chưa ghi nhận lượt vào/ra nào.`;
    }

    mergedEvents.sort((a, b) => a.timestamp - b.timestamp);
    const formattedLines = mergedEvents.slice(-65).map(ev => {
        let dayTag = ev.dateKey;
        if (ev.dateKey === todayInfo.dateKey) dayTag = `Hôm nay (${ev.dateKey})`;
        else if (ev.dateKey === yesterdayInfo.dateKey) dayTag = `Hôm qua (${ev.dateKey})`;

        const actionLabel = ev.type === "JOIN" ? "VÀO server" : "OUT (rời) server";
        const idTag = ev.userId ? ` [ID:${ev.userId}]` : "";
        return `- [${dayTag} lúc ${ev.timeStr}] ${ev.displayName}${idTag} đã ${actionLabel}`;
    });

    return `[NHẬT KÝ VÀO / OUT SERVER (Giờ hiện tại: ${todayInfo.fullStr})]:\n${formattedLines.join("\n")}`;
}

// ==========================================
// 1. NẠP & GHI DỮ LIỆU VÀO KHO LƯU TRỮ (1581430224048885942)
// ==========================================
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
        if (longTermMemories.length > 180) {
            longTermMemories = longTermMemories.slice(-180);
        }
        return true;
    } catch (err) {
        console.error("❌ Lỗi ghi kênh kho lưu trữ:", err);
        return false;
    }
}

function resolveMentionsForMemory(text, guild) {
    return text.replace(/<@!?(\d+)>/g, (match, uid) => {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName;
        return name ? `${name} (<@${uid}>)` : match;
    });
}

function extractAdminNicknameRule(rawContent, isHoangDe) {
    if (!isHoangDe) return null;
    if (rawContent.includes("?")) return null;

    const match = rawContent.match(/^(?:từ\s*(?:nay|giờ)\s*)?(?:hãy\s*)?(?:gọi\s*(?:tao|tôi|anh|chị|mình)\s*là|xưng\s*hô\s*(?:với\s*(?:tao|tôi))?\s*là)\s*["“]?([^"”\n]{1,40})["”]?\s*(?:nhé|nha|đi|nhá)?[.!]?$/i);
    if (match && match[1]?.trim()) {
        return match[1].trim();
    }
    return null;
}

function extractTrainingContent(rawContent) {
    const modIntentCheck = /(khóa\s*mõm|cấm\s*chat|cấm\s*ngôn|mở\s*mõm|gỡ\s*cấm|timeout|unban|gỡ\s*ban|đuổi.*voice|sút.*voice|đá.*voice|cấm.*voice|kick|tiễn.*ra\s*đảo)/i;
    if (modIntentCheck.test(rawContent)) return null;

    const quotedMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:data|dữ\s*liệu|thông\s*tin|này|giúp|cho|là)?\s*[:\-]?\s*["“]([\s\S]+?)["”]\s*$/i);
    if (quotedMatch && quotedMatch[1]?.trim()) return quotedMatch[1].trim();

    const prefixMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:là|data|dữ\s*liệu|thông\s*tin\s*này|giúp|cho|nhé|đi|câu\s*này)?\s*[:\-]?\s*([\s\S]+)$/i);
    if (prefixMatch && prefixMatch[1]?.trim().length >= 4 && !prefixMatch[1].includes("?")) {
        return prefixMatch[1].trim();
    }

    const suffixMatch = rawContent.match(/^([\s\S]+?)\s*(?:lưu\s*(?:thông\s*tin\s*này|data|này)?\s*(?:vào|lại)?\s*(?:đi|nhé|giúp)?|ghi\s*nhớ\s*(?:vào|lại)?\s*(?:đi|nhé)?)\s*[.!]?$/i);
    if (suffixMatch && suffixMatch[1]?.trim().length >= 4 && !suffixMatch[1].includes("?")) {
        return suffixMatch[1].trim();
    }

    return null;
}

// ==========================================
// 2. QUÉT TOÀN BỘ TIN NHẮN HÔM NAY (UTC+7) ĐỂ TÓM TẮT KIỂU META AI
// ==========================================
function isSummaryRequest(rawContent) {
    return /(tóm\s*tắt|có\s*gì\s*hot|hóng\s*biến|tổng\s*hợp|kể\s*lại\s*(?:đoạn|cuộc|chuyện|nãy)|nãy\s*giờ\s*(?:nói|bàn|chuyện)\s*gì|hôm\s*nay\s*(?:có\s*gì|bàn\s*gì|chuyện\s*gì)|lướt\s*qua\s*chat|tóm\s*gọn)/i.test(rawContent);
}

function getStartOfTodayVNTimestamp() {
    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const nowVn = new Date(Date.now() + VN_OFFSET_MS);
    nowVn.setUTCHours(0, 0, 0, 0);
    return nowVn.getTime() - VN_OFFSET_MS;
}

function formatTimeVN(timestampMs) {
    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const d = new Date(timestampMs + VN_OFFSET_MS);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
}

async function buildChannelDigest(message, rawContent) {
    let targetChannel = message.channel;

    const mentionedChannel = message.mentions.channels.first();
    if (mentionedChannel && mentionedChannel.isTextBased()) {
        targetChannel = mentionedChannel;
    } else if (/chat\s*chung/i.test(rawContent)) {
        const generalChan = await message.guild.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);
        if (generalChan && generalChan.isTextBased()) {
            targetChannel = generalChan;
        }
    }

    const startOfTodayMs = getStartOfTodayVNTimestamp();
    const todayMessages = [];
    let beforeId = undefined;
    let reachedYesterday = false;

    for (let page = 0; page < 8; page++) {
        const fetchOptions = { limit: 100 };
        if (beforeId) fetchOptions.before = beforeId;

        const batch = await targetChannel.messages.fetch(fetchOptions).catch(() => null);
        if (!batch || batch.size === 0) break;

        for (const msg of batch.values()) {
            if (msg.createdTimestamp < startOfTodayMs) {
                reachedYesterday = true;
                break;
            }
            if (msg.id !== message.id && !msg.system && msg.content && !msg.content.startsWith("/")) {
                todayMessages.push(msg);
            }
        }

        if (reachedYesterday || batch.size < 100) break;
        beforeId = batch.last().id;
    }

    if (todayMessages.length === 0) {
        return {
            channelName: targetChannel.name,
            totalCount: 0,
            transcript: "(Hôm nay từ 00:00 tới giờ kênh này chưa có ai nhắn gì cả)"
        };
    }

    todayMessages.reverse();

    const selectedMsgs = todayMessages.length > 260
        ? [...todayMessages.slice(0, 60), ...todayMessages.slice(-200)]
        : todayMessages;

    const lines = selectedMsgs.map(m => {
        const timeStr = formatTimeVN(m.createdTimestamp);
        const name = m.author.id === message.client.user.id
            ? "Thầy"
            : (m.member?.displayName || m.author.globalName || m.author.username);
        const cleanText = m.content
            .replace(/<@!?(\d+)>/g, (_, uid) => {
                const mem = message.guild.members.cache.get(uid);
                return mem ? `@${mem.displayName}` : "@ai_đó";
            })
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120);
        return `[${timeStr}] ${name}: ${cleanText}`;
    }).filter(line => line.length > 9);

    return {
        channelName: targetChannel.name,
        totalCount: todayMessages.length,
        transcript: lines.join("\n")
    };
}

// ==========================================
// 3. QUAN SÁT & HỌC VIBE / TIẾNG LÓNG TOÀN SERVER
// ==========================================
function observeServerCulture(message) {
    if (!message.content || message.content.startsWith("/")) return;
    const text = message.content.replace(/<@!?\d+>/g, "").trim();
    if (text.length < 2 || text.length > 200) return;

    const senderName = message.member?.displayName || message.author.username;
    globalRecentChat.push(`[#${message.channel.name}] ${senderName}: ${text.slice(0, 120)}`);
    if (globalRecentChat.length > 24) {
        globalRecentChat = globalRecentChat.slice(-24);
    }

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
        recentAmbientReplies: stats.recentAmbientReplies || []
    };
}

// ==========================================
// 4. QUẢN LÝ KHÓA VOICE TẠM THỜI
// ==========================================
function handleVoiceLockEnforcement(oldState, newState) {
    const member = newState.member;
    if (!member || !newState.channelId) return;

    const expireAt = voiceLockMap.get(member.id);
    if (!expireAt) return;

    if (Date.now() >= expireAt) {
        voiceLockMap.delete(member.id);
        return;
    }

    member.voice.disconnect("Bị Hoàng Đế cấm vào voice tạm thời").catch(() => {});
}

// ==========================================
// 5. XUẤT ẢNH PROFILE & HIỂN THỊ AVATAR KIỂU DYNO
// ==========================================
async function refreshSingleDiscordUrl(url) {
    if (!url) return null;
    if (!url.includes("cdn.discordapp.com/attachments/") && !url.includes("media.discordapp.net/attachments/")) {
        return url;
    }
    const normalized = url.replace("media.discordapp.net/attachments/", "cdn.discordapp.com/attachments/");
    try {
        const response = await fetch("https://discord.com/api/v10/attachments/refresh-urls", {
            method: "POST",
            headers: { "Authorization": `Bot ${process.env.TOKEN}`, "Content-Type": "application/json" },
            body: JSON.stringify({ attachment_urls: [normalized] })
        });
        if (response.ok) {
            const json = await response.json();
            return json?.refreshed_urls?.[0]?.refreshed || url;
        }
    } catch (_) {}
    return url;
}

async function fetchUserProfilePhoto(guild, userId) {
    try {
        const profiles = loadData();
        const p = profiles[userId];
        if (p) {
            const rawUrl = (Array.isArray(p.images) && p.images[0]) ? p.images[0] : p.image;
            if (rawUrl) return await refreshSingleDiscordUrl(rawUrl);
        }
    } catch (_) {}

    try {
        const storageChan = await guild.channels.fetch(PROFILE_STORAGE_ID).catch(() => null);
        if (storageChan && storageChan.isTextBased()) {
            const msgs = await storageChan.messages.fetch({ limit: 100 }).catch(() => null);
            if (msgs) {
                const found = msgs.find(m => m.content.includes(`ID: ${userId}`) && m.attachments.size > 0);
                if (found) return found.attachments.first().url;
            }
        }
    } catch (_) {}

    return null;
}

function buildAvatarEmbedCard(titleName, avatarUrl) {
    const embed = new EmbedBuilder()
        .setTitle(titleName)
        .setColor(0x2B2D31)
        .setImage(avatarUrl);

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setLabel("Open avatar in browser")
            .setStyle(ButtonStyle.Link)
            .setURL(avatarUrl)
    );

    return { embeds: [embed], components: [row] };
}

async function resolveUserAvatarCard(guild, userId) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) {
        const avatarUrl = member.displayAvatarURL({ size: 1024, forceStatic: false });
        const titleName = member.user.username || member.displayName;
        return buildAvatarEmbedCard(titleName, avatarUrl);
    }

    const user = await guild.client.users.fetch(userId).catch(() => null);
    if (user) {
        const avatarUrl = user.displayAvatarURL({ size: 1024, forceStatic: false });
        return buildAvatarEmbedCard(user.username, avatarUrl);
    }

    return null;
}

function resolveServerAvatarCard(guild) {
    const iconUrl = guild.iconURL({ size: 1024, forceStatic: false });
    if (!iconUrl) return null;
    return buildAvatarEmbedCard(guild.name, iconUrl);
}

async function buildFullServerKnowledge(guild, targetUserIds, includeTraffic = false) {
    const sections = [];

    const focusLines = [];
    for (const uid of targetUserIds) {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName || uid;
        const p = getUserLevelProfile(uid);
        const nextFame = getRequiredExpForNextLevel(p.fameLevel);
        const nextContrib = getRequiredExpForNextLevel(p.contribLevel);
        focusLines.push(
            `- ${name} (ID:${uid}): Danh vọng Lv.${p.fameLevel} (${p.fameExp}/${nextFame}), ` +
            `Cống hiến Lv.${p.contribLevel} (${p.contribExp}/${nextContrib}), Donate: ${(p.totalDonatedVnd || 0).toLocaleString("vi-VN")}đ.`
        );
    }
    if (focusLines.length > 0) sections.push(`[NGƯỜI ĐANG NÓI CHUYỆN / ĐƯỢC NHẮC]:\n${focusLines.join("\n")}`);

    try {
        const profiles = loadData();
        const profileEntries = Object.entries(profiles);
        if (profileEntries.length > 0) {
            const profileLines = profileEntries.map(([uid, info]) => {
                const member = guild.members.cache.get(uid);
                const discordName = member?.displayName || member?.user?.username || uid;
                const imgCount = Array.isArray(info.images) ? info.images.length : (info.image ? 1 : 0);
                const bday = (info.day && info.month) ? formatBirthday(info.day, info.month, info.year) : "Chưa rõ";
                return `- ID:${uid} | Nick:${discordName} | Tên:${info.name || "?"} | Quê:${info.location || "?"} | Sở thích:${info.hobbies || "?"} | Sinh nhật:${bday} | Slogan:"${info.slogan || ""}" | Có ${imgCount} ảnh`;
            });
            sections.push(`[HỒ SƠ SẢNH DANH VỌNG]:\n${profileLines.join("\n")}`);
        }
    } catch (_) {}

    try {
        if (fs.existsSync(FUND_FILE_PATH)) {
            const fundData = JSON.parse(fs.readFileSync(FUND_FILE_PATH, "utf8"));
            const donors = fundData.donors || {};
            const totalFund = Object.values(donors).reduce((s, v) => s + (Number(v) || 0), 0);
            const topDonors = Object.entries(donors)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 5)
                .map(([uid, amt], idx) => {
                    const m = guild.members.cache.get(uid);
                    return `#${idx + 1} ${m?.displayName || uid} (ID:${uid} - ${Number(amt).toLocaleString("vi-VN")}đ)`;
                });
            sections.push(`[QUỸ & TOP DONATE]: Quỹ ${totalFund.toLocaleString("vi-VN")}đ. Top: ${topDonors.join(", ") || "Trống"}.`);
        }

        if (fs.existsSync(LEVELS_FILE_PATH)) {
            const allLevels = JSON.parse(fs.readFileSync(LEVELS_FILE_PATH, "utf8"));
            const topFame = Object.entries(allLevels)
                .sort(([, a], [, b]) => (b.fameLevel - a.fameLevel) || (b.fameExp - a.fameExp))
                .slice(0, 5)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.fameLevel})`);
            const topContrib = Object.entries(allLevels)
                .sort(([, a], [, b]) => (b.contribLevel - a.contribLevel) || (b.contribExp - a.contribExp))
                .slice(0, 5)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.contribLevel})`);
            sections.push(`[BXH LEVEL]: Danh vọng: ${topFame.join(", ")} | Cống hiến: ${topContrib.join(", ")}.`);
        }
    } catch (_) {}

    try {
        const events = loadEventsData();
        const eventList = Object.values(events).map(e => `${e.name} (${e.day}/${e.month})`);
        if (eventList.length > 0) sections.push(`[SỰ KIỆN]: ${eventList.join(", ")}.`);
    } catch (_) {}

    if (includeTraffic) {
        const trafficText = await buildMemberTrafficContext(guild);
        sections.push(trafficText);
    }

    return sections.join("\n\n");
}

// ==========================================
// 6. THỰC THI LỆNH QUẢN TRỊ TỪ HOÀNG ĐẾ / ĐẠI CA
// ==========================================
async function executeAdminAction(guild, actionTag, executorMember) {
    const parts = actionTag.split("|");
    const action = (parts[0] || "").toUpperCase().trim();
    const targetId = (parts[1] || "").replace(/\D/g, "");
    const minutes = Math.max(0, Number(parts[2]) || 0);
    const reason = (parts[3] || "Lệnh từ Hoàng Đế").trim();

    if (!targetId) return "❌ Không xác định được ID người cần xử lý.";
    if (targetId === BOSS_ID || targetId === guild.client.user.id) {
        return "⚠️ Không thể thực hiện lệnh này lên Đại ca hoặc bot.";
    }

    if (action === "UNBAN") {
        const unbanned = await guild.members.unban(targetId, `Gỡ ban bởi ${executorMember.user.tag}`).catch(() => null);
        return unbanned
            ? `✅ Đã gỡ ban cho **${unbanned.tag || targetId}**.`
            : `❌ Không tìm thấy \`${targetId}\` trong danh sách bị ban.`;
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
            const timeLabel = minutes > 0 ? `${applyMinutes} phút` : "vĩnh viễn (28 ngày tối đa)";
            return `✅ Đã khóa mõm **${targetMember.displayName}** (${timeLabel}).`;
        }

        if (action === "UNTIMEOUT") {
            await targetMember.timeout(null, `Gỡ cấm chat bởi ${executorMember.user.tag}`);
            return `✅ Đã mở khóa mõm cho **${targetMember.displayName}**.`;
        }

        if (action === "VOICE_KICK") {
            if (minutes > 0) {
                voiceLockMap.set(targetId, Date.now() + minutes * 60 * 1000);
            }
            if (targetMember.voice?.channel) {
                await targetMember.voice.disconnect(`${reason} (bởi ${executorMember.user.tag})`);
                return minutes > 0
                    ? `✅ Đã đá **${targetMember.displayName}** khỏi voice và cấm vào lại trong **${minutes} phút**.`
                    : `✅ Đã đá **${targetMember.displayName}** khỏi phòng voice.`;
            }
            return minutes > 0
                ? `✅ Đã khóa quyền vào voice của **${targetMember.displayName}** trong **${minutes} phút**.`
                : `ℹ️ **${targetMember.displayName}** hiện không ở trong phòng voice nào.`;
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
            await targetMember.ban({ deleteMessageSeconds: 60 * 60, reason: `${reason} (bởi ${executorMember.user.tag})` });
            return `✅ Đã ban vĩnh viễn **${targetMember.displayName}** khỏi server.`;
        }
    } catch (err) {
        console.error("❌ Lỗi thực thi lệnh Mod AI:", err);
        return `❌ Bot thiếu quyền hoặc role của **${targetMember.displayName}** cao hơn bot.`;
    }

    return null;
}

// ==========================================
// 7. HÀM GỌI GEMINI SIÊU TỐC (CHỐNG 503 & MỞ KHÓA GEN Z)
// ==========================================
async function askGemini(systemPrompt, userPrompt, maxTokens = 160, temperature = 0.8) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    const defaultModels = [
        { name: "gemini-flash-lite-latest", useThinkingBudget: false },
        { name: "gemini-2.5-flash-lite", useThinkingBudget: false },
        { name: "gemini-flash-latest", useThinkingBudget: true },
        { name: "gemini-2.5-flash", useThinkingBudget: true },
        { name: "gemini-2.0-flash", useThinkingBudget: false }
    ];

    const modelsToTry = cachedFastModel
        ? [
            defaultModels.find(m => m.name === cachedFastModel) || { name: cachedFastModel, useThinkingBudget: false },
            ...defaultModels.filter(m => m.name !== cachedFastModel)
          ]
        : defaultModels;

    const safetySettings = [
        { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
    ];

    for (const model of modelsToTry) {
        const startTime = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.name}:generateContent?key=${apiKey}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6500);

        const generationConfig = {
            temperature,
            maxOutputTokens: maxTokens
        };
        if (model.useThinkingBudget) {
            generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }

        try {
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
                    safetySettings,
                    generationConfig
                })
            });
            clearTimeout(timeout);

            if (response.ok) {
                const data = await response.json();
                const replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (replyText) {
                    cachedFastModel = model.name;
                    console.log(`⚡ AI phản hồi sau ${Date.now() - startTime}ms (${model.name})`);
                    return replyText.trim();
                }
            } else {
                const errText = await response.text().catch(() => "");
                console.warn(`⚠️ ${model.name} lỗi ${response.status} (${Date.now() - startTime}ms): ${errText.slice(0, 90)}`);
            }
        } catch (err) {
            clearTimeout(timeout);
            console.warn(`⚠️ ${model.name} timeout (${Date.now() - startTime}ms): ${err.message}`);
        }
    }

    return null;
}

// ==========================================
// 8. BỘ XỬ LÝ HỘI THOẠI CHÍNH
// ==========================================
async function handleAiConversation(message, client) {
    if (!message.guild || message.author.bot || message.system) return false;

    if (message.channel.id === MEMORY_CHANNEL_ID) {
        const text = message.content.trim();
        if (text) longTermMemories.push(text);
        return false;
    }

    if (message.channel.id !== TRAINING_CHANNEL_ID) {
        observeServerCulture(message);
    }

    if (message.mentions.everyone) return false;

    const isMentioned = message.mentions.users.has(client.user.id);
    let isReplyingToBot = false;

    if (message.reference?.messageId) {
        const cachedRef = message.channel.messages.cache.get(message.reference.messageId);
        const refMsg = cachedRef || await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (refMsg && refMsg.author?.id === client.user.id) {
            isReplyingToBot = true;
        }
    }

    const now = Date.now();
    const currentStats = loadSlangStats();
    const isGeneralChat = message.channel.id === GENERAL_CHAT_CHANNEL_ID;
    const isValidChatMsg = message.content.trim().length >= 8 && !message.content.startsWith("/") && !message.content.includes("http");
    const isAmbientChime =
        isGeneralChat &&
        !isMentioned &&
        !isReplyingToBot &&
        isValidChatMsg &&
        now >= currentStats.nextAmbientAllowedAt &&
        Math.random() < 0.008;

    if (!isMentioned && !isReplyingToBot && !isAmbientChime) return false;

    const lastUsed = userCooldowns.get(message.author.id) || 0;
    if (now - lastUsed < 1200) return true;
    userCooldowns.set(message.author.id, now);

    if (!isMemoryLoaded) {
        await syncMemoriesFromChannel(client);
    }

    if (!isAmbientChime) {
        message.channel.sendTyping().catch(() => {});
    }

    const rawContent = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "")
        .trim();

    const senderName = message.member?.displayName || message.author.globalName || message.author.username;
    const isBoss = message.author.id === BOSS_ID;
    const isHoangDe = isBoss || Boolean(message.member?.roles?.cache?.has(HOANG_DE_ROLE_ID));
    const isMyNu = Boolean(message.member?.roles?.cache?.has(MY_NU_ROLE_ID));
    const isNamNhan = Boolean(message.member?.roles?.cache?.has(NAM_NHAN_ROLE_ID));
    const isTrainingChannel = message.channel.id === TRAINING_CHANNEL_ID;

    // 1A) XỬ LÝ KHI ADMIN HOÀNG ĐẾ YÊU CẦU ĐỔI CÁCH XƯNG HÔ / BIỆT DANH RIÊNG
    if (!isAmbientChime && isHoangDe) {
        const customTitle = extractAdminNicknameRule(rawContent, isHoangDe);
        if (customTitle) {
            const ruleEntry = `👑 **[XƯNG HÔ ADMIN - ID:${message.author.id}]**: Khi nói chuyện với ${senderName} (<@${message.author.id}>), bắt buộc gọi họ là "${customTitle}" theo yêu cầu riêng của họ.`;
            const saved = await saveNewMemory(client, ruleEntry);
            if (saved) {
                const ack = isBoss
                    ? `dạ rõ ${customTitle}, em nhớ rồi`
                    : `ok ${customTitle}, em nhớ rồi`;
                await message.reply({ content: ack, allowedMentions: { repliedUser: false } }).catch(() => {});
                return true;
            }
        }
    }

    // 1B) XỬ LÝ LƯU DỮ LIỆU VÀO KÊNH 1581430224048885942
    if (!isAmbientChime) {
        const trainingData = extractTrainingContent(rawContent);
        if (trainingData) {
            const resolvedData = resolveMentionsForMemory(trainingData, message.guild);
            const formattedEntry = `📦 **[DATA - ${senderName} (ID:${message.author.id})]**: ${resolvedData}`;
            const saved = await saveNewMemory(client, formattedEntry);

            if (saved) {
                if (isTrainingChannel) {
                    const trainingReply = `✅ Đã lưu vào kho dữ liệu:\n> ${resolvedData}`;
                    await message.reply({ content: trainingReply.slice(0, 1900), allowedMentions: { repliedUser: false } }).catch(() => {});
                    return true;
                }

                let naturalAck = "ok nhớ rồi";
                if (isBoss) {
                    const bossReplies = ["dạ rõ đại ca", "ok đại ca em nhớ rồi", "dạ nắm được rồi đại ca"];
                    naturalAck = bossReplies[Math.floor(Math.random() * bossReplies.length)];
                } else if (isHoangDe) {
                    const adminReplies = ["ok sếp, em nhớ rồi", "rồi sếp ơi, nắm được", "dạ ok sếp"];
                    naturalAck = adminReplies[Math.floor(Math.random() * adminReplies.length)];
                } else if (isMyNu) {
                    const girlReplies = ["okela tớ nhớ rồi nha", "rồi cậu ơi, tớ nắm được rồi", "ok tớ ghi nhận nha"];
                    naturalAck = girlReplies[Math.floor(Math.random() * girlReplies.length)];
                } else if (isNamNhan) {
                    const boyReplies = ["ok trò, thầy nhớ rồi", "rồi trò, nắm được", "okela thầy ghi nhận"];
                    naturalAck = boyReplies[Math.floor(Math.random() * boyReplies.length)];
                } else {
                    const normReplies = ["ok nhớ rồi", "rồi nha", "okela nắm được", "biết rồi"];
                    naturalAck = normReplies[Math.floor(Math.random() * normReplies.length)];
                }

                await message.reply({ content: naturalAck, allowedMentions: { repliedUser: false } }).catch(() => {});
                return true;
            }
        }
    }

    // 2) QUY TẮC XƯNG HÔ RIÊNG THEO ROLE & ĐẠI CA
    let personaRule = `Xưng "tôi" hoặc "thầy", gọi người nhắn là "ông", "bà" hoặc "bro" cực kỳ thoải mái như bạn bè cùng server.`;
    if (isBoss) {
        personaRule = `Người nhắn là ĐẠI CA (ID:${BOSS_ID}). Mặc định xưng "em", gọi "đại ca" (gọn gàng, thân thiết, CẤM gọi bro). Nếu Đại ca có quy định gọi kiểu khác trong [TRÍ NHỚ TRAINING] hoặc vừa yêu cầu trong chat thì gọi đúng theo ý Đại ca.`;
    } else if (isHoangDe) {
        personaRule = `Người nhắn là ADMIN HOÀNG ĐẾ (ID:${message.author.id}). Mặc định xưng "em", gọi "sếp" (ngắn gọn, nể trọng, CẤM TUYỆT ĐỐI gọi bro/ông/bà/trò). ĐẶC BIỆT: Nếu trong [TRÍ NHỚ TRAINING] hoặc cuộc trò chuyện này họ yêu cầu gọi bằng tên/danh xưng khác (ví dụ "anh hai", "chủ tịch"...), BẮT BUỘC nghe theo và gọi đúng danh xưng đó.`;
    } else if (isMyNu) {
        personaRule = `Người nhắn có role @Mỹ nữ. Bắt buộc xưng "tớ", gọi người nhắn là "cậu" (tự nhiên, dễ thương, ngắn gọn).`;
    } else if (isNamNhan) {
        personaRule = `Người nhắn có role @Nam nhân. Bắt buộc xưng "thầy", gọi người nhắn là "trò" (nhây nhẹ, hài hước kiểu thầy trò).`;
    }

    const { slangList, userVibeSamples, recentAmbientReplies } = getLearnedSlangSummary(message.author.id);
    const memoryContext = longTermMemories.length > 0 ? longTermMemories.slice(-65).join("\n") : "(Trống)";

    // 3) CHẾ ĐỘ TÓM TẮT TOÀN BỘ CHAT HÔM NAY (KIỂU META AI)
    if (!isAmbientChime && isSummaryRequest(rawContent)) {
        const digest = await buildChannelDigest(message, rawContent);

        const summarySystemPrompt = `
Bạn là "Thầy" — một thành viên Gen Z hóng hớt trong server Discord "${message.guild.name}".
NHIỆM VỤ: Tóm tắt toàn bộ diễn biến cuộc trò chuyện trong ngày hôm nay (từ 00:00 đến hiện tại) của kênh #${digest.channelName} theo phong cách kể chuyện hóng biến của Meta AI trên Messenger:
- Kể tự nhiên, gần gũi, hài hước, cà khịa nhẹ đúng vibe server, tuyệt đối KHÔNG liệt kê cứng nhắc kiểu "1. A nói..., 2. B nói...".
- Xâu chuỗi các chủ đề/drama nổi bật từ sáng đến tối (ai khịa ai, kèo cọt gì, dùng từ lóng server như ${slangList} nếu hợp).
- Gói gọn súc tích trong 3 đến 5 câu, không kính ngữ sến súa, KHÔNG spam icon cười ":)))" hay "=)))".
- ${personaRule}

[TRÍ NHỚ TRAINING]:
${memoryContext}
`.trim();

        const summaryUserPrompt = `[Người hỏi: ${senderName}]: "${rawContent}"\n\n[Toàn bộ ${digest.totalCount} tin nhắn trong ngày hôm nay của #${digest.channelName}]:\n${digest.transcript}`;

        const summaryReply = await askGemini(summarySystemPrompt, summaryUserPrompt, 350, 0.8);
        if (!summaryReply) return false;

        const cleanSummary = summaryReply.replace(/[\s]*[:=]\){2,}\s*$/g, "").trim();
        await message.reply({
            content: cleanSummary.slice(0, 1900),
            allowedMentions: { repliedUser: false }
        }).catch(() => {});
        return true;
    }

    // 4) CHẾ ĐỘ CHAT THƯỜNG, HIỆN AVATAR, HÓNG CHUYỆN, TRA CỨU VÀO/OUT, XUẤT ẢNH & LỆNH ADMIN
    let recentCollection = message.channel.messages.cache.last(6);
    if (!recentCollection || recentCollection.length < 2) {
        const fetched = await message.channel.messages.fetch({ limit: 6 }).catch(() => null);
        recentCollection = fetched ? Array.from(fetched.values()).reverse() : [];
    }

    const channelContextLines = recentCollection
        .filter(m => m.id !== message.id && m.content)
        .slice(-5)
        .map(m => {
            const authorLabel = m.author.id === client.user.id
                ? "Thầy (Bạn)"
                : (m.member?.displayName || m.author.username);
            const cleanMsg = m.content
                .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "@Thầy")
                .replace(/[:=]\){2,}/g, "")
                .trim()
                .slice(0, 120);
            return `${authorLabel}: ${cleanMsg}`;
        });

    const targetUserIds = new Set([message.author.id]);
    message.mentions.users.forEach((u, id) => {
        if (id !== client.user.id && !u.bot) targetUserIds.add(id);
    });

    const isTrafficQuery = /(vào\s*server|out\s*server|rời\s*server|bay\s*màu|ai\s*vào|ai\s*out|ai\s*rời|thành\s*viên\s*mới|mem\s*mới|vào\s*nhóm|out\s*nhóm|welcome|goodbye|chào\s*mừng|tạm\s*biệt)/i.test(rawContent);
    const fullKnowledge = await buildFullServerKnowledge(message.guild, targetUserIds, isTrafficQuery);
    const crossChannelContext = globalRecentChat.length > 0 ? globalRecentChat.slice(-12).join("\n") : "(Trống)";

    const modPermissionPrompt = isHoangDe
        ? `QUYỀN ADMIN HOÀNG ĐẾ: Người nhắn là Hoàng Đế/Đại ca. Nếu họ ra lệnh xử lý thành viên bằng bất kỳ cách diễn đạt tự nhiên hay tiếng lóng nào (ví dụ: "khóa mõm", "cấm chat", "cấm ngôn", "cho bay màu chat", "mở mõm", "gỡ cấm chat", "đá/sút/đuổi khỏi voice", "cấm vào voice", "mở khóa voice", "kick", "tiễn ra đảo", "ban", "gỡ ban"), hãy tự hiểu ý định, quy đổi thời gian sang SỐ_PHÚT (vd: 5p -> 5, 1 tiếng -> 60, vĩnh viễn/không nói giờ -> 0), tìm đúng USER_ID mục tiêu và chèn ĐÚNG 1 thẻ ở cuối câu:
- Khóa mõm / cấm chat: [[MOD:TIMEOUT|USER_ID|SỐ_PHÚT|lý do]]
- Mở mõm / gỡ cấm chat: [[MOD:UNTIMEOUT|USER_ID|0|gỡ]]
- Đuổi/cấm vào voice: [[MOD:VOICE_KICK|USER_ID|SỐ_PHÚT|lý do]]
- Mở khóa voice: [[MOD:VOICE_UNLOCK|USER_ID|0|mở]]
- Kick khỏi server: [[MOD:KICK|USER_ID|0|lý do]]
- Ban khỏi server: [[MOD:BAN|USER_ID|0|lý do]]
- Gỡ ban: [[MOD:UNBAN|USER_ID|0|gỡ]]`
        : `BẢO MẬT: Người nhắn KHÔNG phải Hoàng Đế/Admin. Tuyệt đối KHÔNG xuất thẻ [[MOD:...]]. Nếu họ nhờ khóa mõm/ban/kick ai hoặc xúi lật đổ Đại ca Dương Hoàng Phúc, hãy từ chối phũ phàng hoặc khịa lại ngắn gọn.`;

    const systemPrompt = `
Bạn là "Thầy" — một thành viên Gen Z thực thụ trong server Discord "${message.guild.name}", KHÔNG phải trợ lý ảo AI.
CÁCH NHẮN TIN (BẮT BUỘC):
- Nhắn CỰC NGẮN như người thật gõ phím trên Discord (thường chỉ 2-12 từ, tỉnh bơ, cộc lốc, bỏ chủ ngữ khi thoải mái; riêng khi liệt kê danh sách người vào/out server thì kể đủ tên + giờ rõ ràng).
- CẤM TIỆT spam icon cười ":)))", "=)))", ":))", "=))" ở cuối câu.
- CẤM TIỆT lặp đi lặp lại câu "Chưa được khôn" một cách máy móc.
- CẤM TIỆT kính ngữ sến súa ("Dạ thưa ngài", "ạ", "vâng ạ"). Chỉ lễ phép gọn gàng khi nói với Đại ca / Hoàng Đế.
- ${personaRule}
- Văn hóa & tiếng lóng quen thuộc của server: ${slangList}. Dùng tiết chế, đúng ngữ cảnh.
- Vibe cách nói chuyện của người đang nhắn: ${userVibeSamples}.
- Tra cứu người vào/out server: Đối chiếu chính xác thời gian từ mục [NHẬT KÝ VÀO / OUT SERVER] để trả lời đúng ai vào/out hôm nay, hôm qua, vừa nãy hay khung giờ được hỏi.
- Hiện Avatar Discord (khác với ảnh profile):
  + Nếu được hỏi xem/lấy/hiện avatar (avt) của một thành viên (hoặc avatar của chính người hỏi), chèn [[SHOW_AVATAR:USER_ID]] ở cuối câu (chỉ cần câu dẫn siêu ngắn hoặc để trống nếu chỉ xuất thẻ).
  + Nếu được hỏi xem/lấy/hiện avatar server (avt nhóm/máy chủ), chèn [[SHOW_SERVER_AVATAR]] ở cuối câu.
- Xuất ảnh profile Sảnh Danh Vọng: Nếu được hỏi xin/xem ảnh thật trong hồ sơ sảnh danh vọng của thành viên nào, chèn [[SEND_PHOTO:USER_ID]] ở cuối câu.
- ${modPermissionPrompt}

[TRÍ NHỚ TRAINING]:
${memoryContext}

[CHAT GẦN ĐÂY TOÀN SERVER]:
${crossChannelContext}

${fullKnowledge}
`.trim();

    const randomVibeAngle = AMBIENT_VIBES[Math.floor(Math.random() * AMBIENT_VIBES.length)];
    const avoidRepeatBlock = recentAmbientReplies.length > 0
        ? `\n- TUYỆT ĐỐI KHÔNG lặp lại hoặc na ná các câu đã buông gần đây: ${recentAmbientReplies.map(r => `"${r}"`).join(", ")}.`
        : "";

    const userPrompt = isAmbientChime
        ? `[Bối cảnh #${message.channel.name}]:\n${channelContextLines.join("\n") || "(Trống)"}\n\n[Nhiệm vụ hóng chuyện ngẫu nhiên]: ${senderName} vừa nhắn "${rawContent}". Hãy tự nhiên chen ngang 1 câu duy nhất (3-10 từ) theo phong cách: **${randomVibeAngle}**. Sáng tạo, đa dạng câu chữ, tỉnh bơ, KHÔNG dùng ":)))" và KHÔNG dùng "Chưa được khôn".${avoidRepeatBlock}`
        : `[Chat #${message.channel.name}]:\n${channelContextLines.join("\n") || "(Trống)"}\n\n[Tin nhắn mới từ ${senderName} (ID:${message.author.id})${isBoss ? " (ĐẠI CA)" : isHoangDe ? " (HOÀNG ĐẾ)" : isMyNu ? " (MỸ NỮ)" : isNamNhan ? " (NAM NHÂN)" : ""}]: ${rawContent || "Tag gọi tên"}`;

    const aiResponse = await askGemini(
        systemPrompt,
        userPrompt,
        isTrafficQuery ? 320 : 140,
        isAmbientChime ? 0.95 : 0.78
    );
    if (!aiResponse) return false;

    let finalReplyText = aiResponse;
    let photoAttachmentUrl = null;
    let modActionResult = null;
    let avatarCardPayload = null;

    const modMatch = finalReplyText.match(/\[\[MOD:([^\]]+)\]\]/);
    if (modMatch) {
        finalReplyText = finalReplyText.replace(/\[\[MOD:[^\]]+\]\]/g, "").trim();
        if (isHoangDe) {
            modActionResult = await executeAdminAction(message.guild, modMatch[1], message.member);
        }
    }

    const serverAvatarMatch = finalReplyText.match(/\[\[SHOW_SERVER_AVATAR\]\]/i);
    if (serverAvatarMatch) {
        finalReplyText = finalReplyText.replace(/\[\[SHOW_SERVER_AVATAR\]\]/gi, "").trim();
        avatarCardPayload = resolveServerAvatarCard(message.guild);
        if (!avatarCardPayload) {
            finalReplyText = isBoss ? "server mình chưa đặt avatar đại ca ơi" : "server chưa đặt avatar";
        }
    }

    const userAvatarMatch = finalReplyText.match(/\[\[SHOW_AVATAR:(\d+)\]\]/i);
    if (userAvatarMatch) {
        finalReplyText = finalReplyText.replace(/\[\[SHOW_AVATAR:\d+\]\]/gi, "").trim();
        avatarCardPayload = await resolveUserAvatarCard(message.guild, userAvatarMatch[1]);
        if (!avatarCardPayload) {
            finalReplyText = isBoss ? "em không tìm thấy avatar người này đại ca ơi" : "không tìm thấy avatar người này";
        }
    }

    const photoMatch = finalReplyText.match(/\[\[SEND_PHOTO:(\d+)\]\]/);
    if (photoMatch) {
        finalReplyText = finalReplyText.replace(/\[\[SEND_PHOTO:\d+\]\]/g, "").trim();
        photoAttachmentUrl = await fetchUserProfilePhoto(message.guild, photoMatch[1]);
        if (!photoAttachmentUrl) {
            finalReplyText = isBoss ? "bạn này chưa up ảnh đại ca ơi" : "chưa có ảnh trong sảnh danh vọng";
        }
    }

    finalReplyText = finalReplyText.replace(/[\s]*[:=]\){2,}\s*$/g, "").trim();

    if (modActionResult) {
        finalReplyText = finalReplyText ? `${finalReplyText}\n${modActionResult}` : modActionResult;
    }

    if (!finalReplyText && !photoAttachmentUrl && !avatarCardPayload) return false;

    if (isAmbientChime) {
        scheduleNextAmbientTime(finalReplyText);
    }

    const replyPayload = {
        allowedMentions: { repliedUser: false }
    };

    if (finalReplyText) {
        replyPayload.content = finalReplyText.slice(0, 1900);
    }

    if (avatarCardPayload) {
        replyPayload.embeds = avatarCardPayload.embeds;
        replyPayload.components = avatarCardPayload.components;
    } else if (photoAttachmentUrl) {
        replyPayload.files = [{ attachment: photoAttachmentUrl, name: "profile.png" }];
    }

    await message.reply(replyPayload).catch(async () => {
        if (photoAttachmentUrl) {
            await message.reply({
                content: `${finalReplyText}\n${photoAttachmentUrl}`.slice(0, 1900),
                allowedMentions: { repliedUser: false }
            }).catch(() => {});
        }
    });

    return true;
}

module.exports = {
    syncMemoriesFromChannel,
    handleAiConversation,
    handleVoiceLockEnforcement,
    recordMemberTraffic
};