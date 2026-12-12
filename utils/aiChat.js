const fs = require("fs");
const path = require("path");
const { getUserLevelProfile, getRequiredExpForNextLevel } = require("./levelManager");

const MEMORY_CHANNEL_ID = "1581430224048885942"; // Kênh ẩn lưu trí nhớ & văn hóa server
const BOSS_ID = "678183931274854410";            // ID Đại ca

const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const FUND_FILE_PATH = path.join(DATA_DIR, "server_fund.json");

let longTermMemories = [];
let isMemoryLoaded = false;
let cachedFastModel = null; // Khóa cứng model phản hồi nhanh nhất sau lần gọi đầu
const userCooldowns = new Map();

// 1. Nạp toàn bộ trí nhớ từ kênh ẩn Discord vào RAM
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
    } catch (err) {
        console.error("⚠️ Lỗi nạp trí nhớ từ kênh ẩn:", err);
    }
}

// 2. Lưu một ký ức / câu cửa miệng mới vào kênh ẩn Discord
async function saveNewMemory(client, noteText) {
    try {
        const cleanNote = noteText.replace(/\s+/g, " ").trim().slice(0, 350);
        if (!cleanNote) return false;

        const channel = await client.channels.fetch(MEMORY_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return false;

        await channel.send(cleanNote);
        longTermMemories.push(cleanNote);
        if (longTermMemories.length > 120) {
            longTermMemories = longTermMemories.slice(-120);
        }
        return true;
    } catch (err) {
        console.error("❌ Lỗi lưu trí nhớ vào kênh ẩn:", err);
        return false;
    }
}

// 3. Đọc dữ liệu thật từ hệ thống Level & Quỹ Server cho các user liên quan
function buildLiveServerDataContext(guild, targetUserIds) {
    const lines = [];

    for (const uid of targetUserIds) {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName || uid;
        const p = getUserLevelProfile(uid);
        const nextFameExp = getRequiredExpForNextLevel(p.fameLevel);
        const nextContribExp = getRequiredExpForNextLevel(p.contribLevel);

        lines.push(
            `- "${name}" (<@${uid}>): ` +
            `Danh vọng Lv.${p.fameLevel} (${p.fameExp}/${nextFameExp} EXP, thiếu ${nextFameExp - p.fameExp} EXP lên cấp), ` +
            `Cống hiến Lv.${p.contribLevel} (${p.contribExp}/${nextContribExp} EXP, thiếu ${nextContribExp - p.contribExp} EXP lên cấp), ` +
            `Donate: ${(p.totalDonatedVnd || 0).toLocaleString("vi-VN")}đ.`
        );
    }

    try {
        if (fs.existsSync(FUND_FILE_PATH)) {
            const fundData = JSON.parse(fs.readFileSync(FUND_FILE_PATH, "utf8"));
            const donors = fundData.donors || {};
            const totalFund = Object.values(donors).reduce((sum, val) => sum + (Number(val) || 0), 0);
            const top3 = Object.entries(donors)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 3)
                .map(([uid, amt], idx) => {
                    const m = guild.members.cache.get(uid);
                    return `#${idx + 1} ${m?.displayName || uid} (${Number(amt).toLocaleString("vi-VN")}đ)`;
                });

            lines.push(`- Tổng quỹ server: ${totalFund.toLocaleString("vi-VN")}đ.`);
            if (top3.length > 0) lines.push(`- Top donate: ${top3.join(", ")}.`);
        }
    } catch (_) {}

    return lines.join("\n");
}

// 4. Hàm gọi Gemini siêu tốc (ưu tiên Flash-Lite không thinking -> Flash tắt thinking -> 4-Hydrogen)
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
        const timeout = setTimeout(() => controller.abort(), 6000);

        const generationConfig = {
            temperature: 0.85,
            maxOutputTokens: 160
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

// 5. Bộ xử lý chính khi có người tag hoặc reply bot
async function handleAiConversation(message, client) {
    if (!message.guild || message.author.bot || message.system) return false;
    if (message.channel.id === MEMORY_CHANNEL_ID) return false;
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

    // Cooldown 1.5 giây/người
    const now = Date.now();
    const lastUsed = userCooldowns.get(message.author.id) || 0;
    if (now - lastUsed < 1500) return true;
    userCooldowns.set(message.author.id, now);

    if (!isMemoryLoaded) {
        await syncMemoriesFromChannel(client);
    }

    // Chạy hiệu ứng đang nhập song song (không await để tiết kiệm độ trễ)
    message.channel.sendTyping().catch(() => {});

    const rawContent = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "")
        .trim();

    const senderName = message.member?.displayName || message.author.globalName || message.author.username;
    const isBoss = message.author.id === BOSS_ID;

    // Lệnh dạy bot nhớ thông tin / cách nói chuyện mới
    const teachRegex = /^(học|nhớ|ghi nhớ|lưu)\s*(giúp|cho|nhé|đi|câu này|cách nói|thông tin)?[:\s-]*(.+)/i;
    const teachMatch = rawContent.match(teachRegex);

    if (teachMatch && teachMatch[3] && teachMatch[3].trim().length >= 4) {
        const thingToLearn = teachMatch[3].trim();
        const saved = await saveNewMemory(client, `[${senderName} dạy]: ${thingToLearn}`);

        if (saved) {
            const confirmReply = isBoss
                ? `Dạ rõ thưa đại ca, em đã khắc cốt ghi tâm vụ "${thingToLearn}" rồi ạ!`
                : `Okela bro, đã nạp "${thingToLearn}" vào não rồi nhé 🧠✨`;
            await message.reply({ content: confirmReply, allowedMentions: { repliedUser: false } }).catch(() => {});
            return true;
        }
    }

    // Ưu tiên lấy 8 tin gần nhất từ RAM cache (0ms), chỉ gọi API fetch nếu cache trống
    let recentCollection = message.channel.messages.cache.last(8);
    if (!recentCollection || recentCollection.length < 2) {
        const fetched = await message.channel.messages.fetch({ limit: 8 }).catch(() => null);
        recentCollection = fetched ? Array.from(fetched.values()).reverse() : [];
    }

    const chatContextLines = recentCollection
        .filter(m => m.id !== message.id && m.content)
        .slice(-6)
        .map(m => {
            const authorLabel = m.author.id === client.user.id
                ? "Thầy (Bạn)"
                : (m.member?.displayName || m.author.username);
            const cleanMsg = m.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "@Thầy").slice(0, 140);
            return `${authorLabel}: ${cleanMsg}`;
        });

    const targetUserIds = new Set([message.author.id]);
    message.mentions.users.forEach((u, id) => {
        if (id !== client.user.id && !u.bot) targetUserIds.add(id);
    });

    const liveDataContext = buildLiveServerDataContext(message.guild, targetUserIds);
    const memoryContext = longTermMemories.length > 0
        ? longTermMemories.slice(-40).join("\n")
        : "(Chưa có ghi chú riêng nào)";

    const systemPrompt = `
Bạn là "Thầy" — một thành viên Gen Z trẻ trung, hài hước, lầy lội nhẹ nhàng trong server Discord "${message.guild.name}".
QUY TẮC:
- Trả lời cực kỳ ngắn gọn (1-2 câu), tự nhiên như chat Discord đời thường (bro, ông, bà, đỉnh nóc, keo lì, suy, vãi, đc, ko...), biết quăng miếng bắt trend.
- TUYỆT ĐỐI KHÔNG nói giọng robot AI, không liệt kê gạch đầu dòng.
- Nếu người nhắn là Đại ca (ID ${BOSS_ID}): xưng "em", gọi "đại ca" lễ phép nhưng thân thiết. Thành viên khác thì xưng "tôi" hoặc "thầy".
- Hỏi về cấp độ, EXP, donate, quỹ server thì trả lời ĐÚNG số liệu từ [DỮ LIỆU HỆ THỐNG].

[TRÍ NHỚ & VĂN HÓA SERVER]:
${memoryContext}

[DỮ LIỆU HỆ THỐNG]:
${liveDataContext}
`.trim();

    const userPrompt = `
[Chat gần đây #${message.channel.name}]:
${chatContextLines.length > 0 ? chatContextLines.join("\n") : "(Trống)"}

[Tin nhắn mới]:
${senderName}${isBoss ? " (ĐẠI CA)" : ""}: ${rawContent || "Tag gọi tên bạn"}
`.trim();

    const aiResponse = await askGemini(systemPrompt, userPrompt);
    if (!aiResponse) return false;

    await message.reply({
        content: aiResponse.slice(0, 1900),
        allowedMentions: { repliedUser: false }
    }).catch(() => {});

    return true;
}

module.exports = {
    syncMemoriesFromChannel,
    handleAiConversation
};