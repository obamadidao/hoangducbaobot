const fs = require("fs");
const path = require("path");
const { loadData, loadEventsData, formatBirthday } = require("./db");
const { getUserLevelProfile, getRequiredExpForNextLevel } = require("./levelManager");

const MEMORY_CHANNEL_ID = "1581430224048885942";   // Kênh #luu-tai-nguyen-chat-bot
const PROFILE_STORAGE_ID = "1517795059121262612";  // Kênh #profile-images-storage
const BOSS_ID = "678183931274854410";              // ID Đại ca

const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const FUND_FILE_PATH = path.join(DATA_DIR, "server_fund.json");
const LEVELS_FILE_PATH = path.join(DATA_DIR, "user_levels.json");
const ANTIRAID_FILE_PATH = path.join(__dirname, "..", "antiraid.json");

let longTermMemories = [];
let globalRecentChat = [];
let isMemoryLoaded = false;
let cachedFastModel = null;
const userCooldowns = new Map();

// 1. Nạp toàn bộ trí nhớ vĩnh viễn từ kênh ẩn Discord vào RAM
async function syncMemoriesFromChannel(client) {
    try {
        const channel = await client.channels.fetch(MEMORY_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return;

        const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
        if (!messages) return;

        longTermMemories = Array.from(messages.values())
            .reverse()
            .map(m => m.content.trim())
            .filter(text => text.length > 0);

        isMemoryLoaded = true;
        console.log(`🧠 Đã nạp ${longTermMemories.length} mục trí nhớ từ #${channel.name}`);
    } catch (err) {
        console.error("⚠️ Lỗi nạp trí nhớ từ kênh ẩn:", err);
    }
}

// 2. Lưu một ký ức / dữ liệu training mới vào kênh ẩn Discord
async function saveNewMemory(client, noteText) {
    try {
        const cleanNote = noteText.trim().slice(0, 1500);
        if (!cleanNote) return false;

        const channel = await client.channels.fetch(MEMORY_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return false;

        await channel.send(cleanNote);
        longTermMemories.push(cleanNote);
        if (longTermMemories.length > 150) {
            longTermMemories = longTermMemories.slice(-150);
        }
        return true;
    } catch (err) {
        console.error("❌ Lỗi lưu trí nhớ vào kênh ẩn:", err);
        return false;
    }
}

// Làm mới link ảnh CDN Discord để không bao giờ bị lỗi ảnh hết hạn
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

// Lấy link ảnh mới nhất của 1 user từ db.js hoặc trực tiếp từ kênh #profile-images-storage
async function fetchUserProfilePhoto(guild, userId) {
    // Nguồn 1: Đọc từ database hồ sơ (db.js)
    try {
        const profiles = loadData();
        const p = profiles[userId];
        if (p) {
            const rawUrl = (Array.isArray(p.images) && p.images[0]) ? p.images[0] : p.image;
            if (rawUrl) {
                return await refreshSingleDiscordUrl(rawUrl);
            }
        }
    } catch (_) {}

    // Nguồn 2: Quét dự phòng trực tiếp trong kênh #profile-images-storage (1517795059121262612)
    try {
        const storageChan = await guild.channels.fetch(PROFILE_STORAGE_ID).catch(() => null);
        if (storageChan && storageChan.isTextBased()) {
            const msgs = await storageChan.messages.fetch({ limit: 100 }).catch(() => null);
            if (msgs) {
                const found = msgs.find(m => m.content.includes(`ID: ${userId}`) && m.attachments.size > 0);
                if (found) {
                    return found.attachments.first().url;
                }
            }
        }
    } catch (_) {}

    return null;
}

// Chuyển các <@ID> trong câu training thành "Tên (<@ID>)"
function resolveMentionsForMemory(text, guild) {
    return text.replace(/<@!?(\d+)>/g, (match, uid) => {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName;
        return name ? `${name} (<@${uid}>)` : match;
    });
}

// Trích xuất nội dung cần training
function extractTrainingContent(rawContent) {
    const quotedMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:data|dữ\s*liệu|thông\s*tin|này|giúp|cho)?\s*[:\-]?\s*["“]([\s\S]+?)["”]\s*$/i);
    if (quotedMatch && quotedMatch[1]?.trim()) return quotedMatch[1].trim();

    const prefixMatch = rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ|nạp)\s*(?:data|dữ\s*liệu|thông\s*tin\s*này|giúp|cho|nhé|đi|câu\s*này)?\s*[:\-]\s*([\s\S]+)$/i)
        || rawContent.match(/^(?:lưu|train|training|nhớ|học|ghi\s*nhớ)\s+(?:giúp|cho|nhé|đi|câu\s*này|thông\s*tin)?\s*([\s\S]+)$/i);
    if (prefixMatch && prefixMatch[1]?.trim().length >= 3) return prefixMatch[1].trim();

    const suffixMatch = rawContent.match(/^([\s\S]+?)\s*(?:lưu\s*(?:thông\s*tin\s*này|data|này)?\s*(?:vào|lại)?\s*(?:đi|nhé|giúp)?|ghi\s*nhớ\s*(?:vào|lại)?\s*(?:đi|nhé)?)\s*[.!]?$/i);
    if (suffixMatch && suffixMatch[1]?.trim().length >= 4) return suffixMatch[1].trim();

    return null;
}

// 3. TỔNG HỢP TOÀN BỘ DỮ LIỆU SỐNG CỦA SERVER (Profile, Level, Donate, Quỹ, Sự kiện, AntiRaid)
function buildFullServerKnowledge(guild, targetUserIds, queryText) {
    const sections = [];
    const lowerQuery = (queryText || "").toLowerCase();

    // A. DỮ LIỆU CHI TIẾT NGƯỜI ĐANG HỎI & NGƯỜI ĐƯỢC TAG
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
    if (focusLines.length > 0) {
        sections.push(`[NGƯỜI LIÊN QUAN TRỰC TIẾP]:\n${focusLines.join("\n")}`);
    }

    // B. HỒ SƠ SẢNH DANH VỌNG (db.js) — TÊN, QUÊ QUÁN, SỞ THÍCH, SINH NHẬT, TRẠNG THÁI ẢNH
    try {
        const profiles = loadData();
        const profileEntries = Object.entries(profiles);
        if (profileEntries.length > 0) {
            const profileLines = profileEntries.map(([uid, info]) => {
                const member = guild.members.cache.get(uid);
                const discordName = member?.displayName || member?.user?.username || uid;
                const imgCount = Array.isArray(info.images) ? info.images.length : (info.image ? 1 : 0);
                const bday = (info.day && info.month) ? formatBirthday(info.day, info.month, info.year) : "Chưa rõ";
                return `- ID:${uid} | Nick:${discordName} | Tên thật:${info.name || "?"} | Quê:${info.location || "?"} | Sở thích:${info.hobbies || "?"} | Sinh nhật:${bday} | Slogan:"${info.slogan || ""}" | Có ${imgCount} ảnh profile`;
            });
            sections.push(`[DANH SÁCH PROFILE SẢNH DANH VỌNG (${profileLines.length} người)]:\n${profileLines.join("\n")}`);
        }
    } catch (_) {}

    // C. QUỸ SERVER & BẢNG XẾP HẠNG DONATE / LEVEL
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
            sections.push(`[QUỸ & TOP DONATE]: Tổng quỹ: ${totalFund.toLocaleString("vi-VN")}đ. Top: ${topDonors.join(", ") || "Chưa có"}.`);
        }

        if (fs.existsSync(LEVELS_FILE_PATH)) {
            const allLevels = JSON.parse(fs.readFileSync(LEVELS_FILE_PATH, "utf8"));
            const topFame = Object.entries(allLevels)
                .sort(([, a], [, b]) => (b.fameLevel - a.fameLevel) || (b.fameExp - a.fameExp))
                .slice(0, 3)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.fameLevel})`);
            const topContrib = Object.entries(allLevels)
                .sort(([, a], [, b]) => (b.contribLevel - a.contribLevel) || (b.contribExp - a.contribExp))
                .slice(0, 3)
                .map(([uid, d], i) => `#${i + 1} ${guild.members.cache.get(uid)?.displayName || uid} (ID:${uid}, Lv.${d.contribLevel})`);
            sections.push(`[TOP LEVEL]: Danh vọng: ${topFame.join(", ")} | Cống hiến: ${topContrib.join(", ")}.`);
        }
    } catch (_) {}

    // D. SỰ KIỆN SERVER & THỐNG KÊ ANTI-RAID
    try {
        const events = loadEventsData();
        const eventList = Object.values(events).map(e => `${e.name} (${e.day}/${e.month})`);
        if (eventList.length > 0) {
            sections.push(`[SỰ KIỆN SERVER]: ${eventList.join(", ")}.`);
        }
        if (fs.existsSync(ANTIRAID_FILE_PATH)) {
            const raidStats = JSON.parse(fs.readFileSync(ANTIRAID_FILE_PATH, "utf8"));
            sections.push(`[AN NINH]: Đã ban tổng cộng ${raidStats.totalBanned || 0} tài khoản raid/spam.`);
        }
    } catch (_) {}

    return sections.join("\n\n");
}

// 4. Hàm gọi Gemini siêu tốc
async function askGemini(systemPrompt, userPrompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return "⚠️ Chưa gắn `GEMINI_API_KEY` trên Railway rồi đại ca ơi!";

    const defaultModels = [
        { name: "gemini-flash-lite-latest", useThinkingBudget: false },
        { name: "gemini-flash-latest", useThinkingBudget: true },
        { name: "gemini-4-hydrogen", useThinkingBudget: false }
    ];

    const modelsToTry = cachedFastModel
        ? [
            defaultModels.find(m => m.name === cachedFastModel) || { name: cachedFastModel, useThinkingBudget: false },
            ...defaultModels.filter(m => m.name !== cachedFastModel)
          ]
        : defaultModels;

    for (const model of modelsToTry) {
        const startTime = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.name}:generateContent?key=${apiKey}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6500);

        const generationConfig = {
            temperature: 0.55,
            maxOutputTokens: 110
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
                console.warn(`⚠️ ${model.name} lỗi ${response.status} (${Date.now() - startTime}ms): ${errText.slice(0, 120)}`);
            }
        } catch (err) {
            clearTimeout(timeout);
            console.warn(`⚠️ ${model.name} timeout/lỗi mạng (${Date.now() - startTime}ms): ${err.message}`);
        }
    }

    return null;
}

function pushGlobalChatHistory(channelName, speaker, text) {
    globalRecentChat.push(`[#${channelName}] ${speaker}: ${text.slice(0, 150)}`);
    if (globalRecentChat.length > 16) {
        globalRecentChat = globalRecentChat.slice(-16);
    }
}

// 5. Bộ xử lý chính
async function handleAiConversation(message, client) {
    if (!message.guild || message.author.bot || message.system) return false;

    // Nếu nhắn trực tiếp vào kênh #luu-tai-nguyen-chat-bot -> nạp ngay vào RAM
    if (message.channel.id === MEMORY_CHANNEL_ID) {
        const text = message.content.trim();
        if (text) longTermMemories.push(text);
        return false;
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

    if (!isMentioned && !isReplyingToBot) return false;

    const now = Date.now();
    const lastUsed = userCooldowns.get(message.author.id) || 0;
    if (now - lastUsed < 1200) return true;
    userCooldowns.set(message.author.id, now);

    if (!isMemoryLoaded) {
        await syncMemoriesFromChannel(client);
    }

    message.channel.sendTyping().catch(() => {});

    const rawContent = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "")
        .trim();

    const senderName = message.member?.displayName || message.author.globalName || message.author.username;
    const isBoss = message.author.id === BOSS_ID;

    // Lệnh Training / Lưu Data (vd: @Thầy lưu "nội dung")
    const trainingData = extractTrainingContent(rawContent);
    if (trainingData) {
        const resolvedData = resolveMentionsForMemory(trainingData, message.guild);
        const formattedEntry = `📦 **[DATA - ${senderName}]**: ${resolvedData}`;
        const saved = await saveNewMemory(client, formattedEntry);

        const confirmReply = saved
            ? (isBoss
                ? `✅ Dạ rõ đại ca, đã lưu vào <#${MEMORY_CHANNEL_ID}>:\n> ${resolvedData}`
                : `✅ Đã lưu vào kho dữ liệu:\n> ${resolvedData}`)
            : `❌ Lỗi: Không ghi được vào kênh <#${MEMORY_CHANNEL_ID}>.`;

        await message.reply({ content: confirmReply.slice(0, 1900), allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
    }

    // Lấy 6 tin gần nhất tại kênh hiện tại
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
            const cleanMsg = m.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "@Thầy").slice(0, 120);
            return `${authorLabel}: ${cleanMsg}`;
        });

    const targetUserIds = new Set([message.author.id]);
    message.mentions.users.forEach((u, id) => {
        if (id !== client.user.id && !u.bot) targetUserIds.add(id);
    });

    const fullKnowledge = buildFullServerKnowledge(message.guild, targetUserIds, rawContent);
    const memoryContext = longTermMemories.length > 0
        ? longTermMemories.slice(-60).join("\n")
        : "(Trống)";
    const crossChannelContext = globalRecentChat.length > 0
        ? globalRecentChat.slice(-10).join("\n")
        : "(Trống)";

    const systemPrompt = `
Bạn là "Thầy" — trợ lý AI thông minh của server Discord "${message.guild.name}".
QUY TẮC BẮT BUỘC:
- Trả lời CỰC KỲ NGẮN GỌN, ĐỦ Ý trong 1 câu duy nhất (tối đa 15-22 từ). CẤM thêm câu cảm thán thừa.
- Nói chuyện tự nhiên như người thật trên Discord, không giọng robot AI.
- Nếu người nhắn là Đại ca (ID ${BOSS_ID}): xưng "em", gọi "đại ca" lễ phép. Thành viên khác xưng "tôi" hoặc "thầy".
- TUYỆT ĐỐI KHÔNG BAO GIỜ tự nhận là "đã lưu / đã cập nhật vào kênh tài nguyên".
- TÍNH NĂNG XUẤT ẢNH PROFILE: Nếu người dùng hỏi xin ảnh / xem ảnh / mặt mũi của một thành viên (kể cả hỏi nối tiếp từ câu trước như "ảnh bạn top 1", "có ảnh bạn ấy không"), hãy tìm đúng người đó trong [DANH SÁCH PROFILE SẢNH DANH VỌNG] hoặc [QUỸ & TOP DONATE], và chèn duy nhất thẻ [[SEND_PHOTO:USER_ID]] ở cuối câu trả lời (thay USER_ID bằng dãy số ID thật của người đó). Nếu người đó không có ảnh profile thì báo ngắn gọn là chưa có ảnh.

[TRÍ NHỚ VĨNH VIỄN]:
${memoryContext}

[HỘI THOẠI GẦN ĐÂY Ở CÁC KÊNH KHÁC]:
${crossChannelContext}

${fullKnowledge}
`.trim();

    const userPrompt = `
[Chat tại kênh hiện tại #${message.channel.name}]:
${channelContextLines.length > 0 ? channelContextLines.join("\n") : "(Trống)"}

[Tin nhắn mới]:
${senderName}${isBoss ? " (ĐẠI CA)" : ""}: ${rawContent || "Tag gọi tên bạn"}
`.trim();

    const aiResponse = await askGemini(systemPrompt, userPrompt);
    if (!aiResponse) return false;

    // Kiểm tra xem AI có kích hoạt thẻ xuất ảnh [[SEND_PHOTO:ID]] không
    let finalReplyText = aiResponse;
    let photoAttachmentUrl = null;
    const photoTagMatch = aiResponse.match(/\[\[SEND_PHOTO:(\d+)\]\]/);

    if (photoTagMatch) {
        const targetPhotoUserId = photoTagMatch[1];
        finalReplyText = aiResponse.replace(/\[\[SEND_PHOTO:\d+\]\]/g, "").trim();
        photoAttachmentUrl = await fetchUserProfilePhoto(message.guild, targetPhotoUserId);

        if (!photoAttachmentUrl) {
            finalReplyText = isBoss
                ? `Dạ đại ca, bạn này chưa cập nhật ảnh trong Sảnh danh vọng ạ.`
                : `Bạn này chưa có ảnh trong Sảnh danh vọng nhé!`;
        }
    }

    pushGlobalChatHistory(message.channel.name, senderName, rawContent || "Tag gọi");
    pushGlobalChatHistory(message.channel.name, "Thầy", finalReplyText);

    const replyPayload = {
        content: finalReplyText.slice(0, 1900) || "Đây nhé!",
        allowedMentions: { repliedUser: false }
    };
    if (photoAttachmentUrl) {
        replyPayload.files = [{ attachment: photoAttachmentUrl, name: "profile.png" }];
    }

    await message.reply(replyPayload).catch(async () => {
        // Dự phòng nếu Discord từ chối gửi file đính kèm trực tiếp -> gửi kèm link ảnh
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
    handleAiConversation
};