const fs = require("fs");
const path = require("path");
const { getUserLevelProfile, getRequiredExpForNextLevel } = require("./levelManager");

const MEMORY_CHANNEL_ID = "1581430224048885942"; // Kênh ẩn lưu trí nhớ & văn hóa server
const BOSS_ID = "678183931274854410";            // ID Đại ca

// Đường dẫn file quỹ server để AI tự đọc dữ liệu donate/quỹ
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const FUND_FILE_PATH = path.join(DATA_DIR, "server_fund.json");

// Bộ nhớ đệm trên RAM giúp phản hồi tức thì 0ms
let longTermMemories = []; // Các dòng kiến thức nạp từ kênh ẩn 1581430224048885942
let isMemoryLoaded = false;
const userCooldowns = new Map(); // Chống spam API (3 giây/người)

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
        console.log(`🧠 Đã nạp ${longTermMemories.length} mục trí nhớ từ kênh ẩn!`);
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

    // Đọc dữ liệu Level & EXP từng người được nhắc tới
    for (const uid of targetUserIds) {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName || uid;
        const p = getUserLevelProfile(uid);
        const nextFameExp = getRequiredExpForNextLevel(p.fameLevel);
        const nextContribExp = getRequiredExpForNextLevel(p.contribLevel);

        lines.push(
            `- Thành viên "${name}" (<@${uid}>): ` +
            `Cấp Danh vọng Lv.${p.fameLevel} (${p.fameExp}/${nextFameExp} EXP, còn thiếu ${nextFameExp - p.fameExp} EXP lên cấp), ` +
            `Cấp Cống hiến Lv.${p.contribLevel} (${p.contribExp}/${nextContribExp} EXP, còn thiếu ${nextContribExp - p.contribExp} EXP lên cấp), ` +
            `Tổng donate: ${(p.totalDonatedVnd || 0).toLocaleString("vi-VN")} VNĐ.`
        );
    }

    // Đọc dữ liệu Quỹ Server & Top Donate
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
                    const dName = m?.displayName || uid;
                    return `#${idx + 1} ${dName} (${Number(amt).toLocaleString("vi-VN")}đ)`;
                });

            lines.push(`- Tổng quỹ donate server đã nhận: ${totalFund.toLocaleString("vi-VN")} VNĐ.`);
            if (top3.length > 0) {
                lines.push(`- Top 3 mạnh thường quân: ${top3.join(", ")}.`);
            }
        }
    } catch (_) {}

    return lines.join("\n");
}

// 4. Hàm gọi Google Gemini API (Tự động dự phòng nhiều model + báo lỗi rõ ràng)
async function askGemini(systemPrompt, userPrompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return "⚠️ Chưa gắn biến `GEMINI_API_KEY` trên Railway rồi đại ca ơi!";
    }

    const modelsToTry = [
        "gemini-2.5-flash",
        "gemini-2.0-flash",
        "gemini-flash-latest"
    ];

    let lastError = "";

    for (const modelName of modelsToTry) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

        try {
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{ text: systemPrompt }]
                    },
                    contents: [
                        {
                            role: "user",
                            parts: [{ text: userPrompt }]
                        }
                    ],
                    generationConfig: {
                        temperature: 0.85,
                        maxOutputTokens: 280
                    }
                })
            });

            if (response.ok) {
                const data = await response.json();
                const replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (replyText) return replyText.trim();
            } else {
                const errText = await response.text().catch(() => "");
                lastError = `Model ${modelName} lỗi ${response.status}: ${errText.slice(0, 120)}`;
                console.error(`❌ ${lastError}`);
            }
        } catch (err) {
            lastError = `Lỗi mạng gọi ${modelName}: ${err.message}`;
            console.error(`❌ ${lastError}`);
        }
    }

    return `⚠️ Lỗi gọi Gemini API: \`${lastError || "Không nhận được phản hồi"}\``;
}

// 5. Bộ xử lý chính khi có người tag hoặc reply bot
async function handleAiConversation(message, client) {
    if (!message.guild || message.author.bot || message.system) return false;
    if (message.channel.id === MEMORY_CHANNEL_ID) return false;

    // Bỏ qua @everyone và @here
    if (message.mentions.everyone) return false;

    const isMentioned = message.mentions.users.has(client.user.id);
    let isReplyingToBot = false;

    if (message.reference?.messageId) {
        const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (refMsg && refMsg.author?.id === client.user.id) {
            isReplyingToBot = true;
        }
    }

    // Chỉ nói chuyện khi được tag trực tiếp hoặc reply vào tin của bot
    if (!isMentioned && !isReplyingToBot) return false;

    // Kiểm tra cooldown 3 giây/người
    const now = Date.now();
    const lastUsed = userCooldowns.get(message.author.id) || 0;
    if (now - lastUsed < 3000) return true;
    userCooldowns.set(message.author.id, now);

    // Nạp trí nhớ lần đầu nếu chưa có trên RAM
    if (!isMemoryLoaded) {
        await syncMemoriesFromChannel(client);
    }

    await message.channel.sendTyping().catch(() => {});

    // Làm sạch nội dung câu hỏi của người dùng
    const rawContent = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "")
        .trim();

    const senderName = message.member?.displayName || message.author.globalName || message.author.username;
    const isBoss = message.author.id === BOSS_ID;

    // Kiểm tra xem người dùng có đang dạy bot nhớ thông tin / cách nói chuyện mới không
    const teachRegex = /^(học|nhớ|ghi nhớ|lưu)\s*(giúp|cho|nhé|đi|câu này|cách nói|thông tin)?[:\s-]*(.+)/i;
    const teachMatch = rawContent.match(teachRegex);

    if (teachMatch && teachMatch[3] && teachMatch[3].trim().length >= 4) {
        const thingToLearn = teachMatch[3].trim();
        const memoryEntry = `[${senderName} dạy]: ${thingToLearn}`;
        const saved = await saveNewMemory(client, memoryEntry);

        if (saved) {
            const confirmReply = isBoss
                ? `Dạ rõ thưa đại ca, em đã khắc cốt ghi tâm vụ "${thingToLearn}" rồi ạ!`
                : `Okela bro, đã nạp "${thingToLearn}" vào não rồi nhé 🧠✨`;
            await message.reply({ content: confirmReply, allowedMentions: { repliedUser: false } }).catch(() => {});
            return true;
        }
    }

    // Lấy 12 tin nhắn gần nhất trong kênh để bắt đúng nhịp câu chuyện & vibe ngôn ngữ của server
    const recentMsgs = await message.channel.messages.fetch({ limit: 12 }).catch(() => null);
    const chatContextLines = recentMsgs
        ? Array.from(recentMsgs.values())
            .reverse()
            .filter(m => m.id !== message.id && m.content)
            .map(m => {
                const authorLabel = m.author.id === client.user.id
                    ? "Thầy (Bạn)"
                    : (m.member?.displayName || m.author.username);
                const cleanMsg = m.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "@Thầy").slice(0, 180);
                return `${authorLabel}: ${cleanMsg}`;
            })
        : [];

    // Thu thập danh sách user liên quan (người hỏi + những người được tag trong câu) để tra dữ liệu thật
    const targetUserIds = new Set([message.author.id]);
    message.mentions.users.forEach((u, id) => {
        if (id !== client.user.id && !u.bot) targetUserIds.add(id);
    });

    const liveDataContext = buildLiveServerDataContext(message.guild, targetUserIds);
    const memoryContext = longTermMemories.length > 0
        ? longTermMemories.slice(-60).join("\n")
        : "(Chưa có ghi chú riêng nào)";

    const systemPrompt = `
Bạn là "Thầy" — một thành viên Gen Z trẻ trung, hài hước, lầy lội nhẹ nhàng trong server Discord "${message.guild.name}".
PHONG CÁCH NÓI CHUYỆN BẮT BUỘC:
- Trò chuyện tự nhiên như một người bạn trẻ trên Discord: ngắn gọn (1 đến 3 câu), dùng ngôn ngữ teen/game thủ Việt Nam đời thường (ví dụ: bro, ông, bà, đỉnh nóc, keo lì, suy, vãi, đc, ko, nha, nhé...), biết quăng miếng bắt trend tự nhiên.
- TUYỆT ĐỐI KHÔNG nói giọng robot trợ lý AI ("Tôi có thể giúp gì cho bạn", "Dưới đây là thông tin...", "Là một AI..."), không liệt kê gạch đầu dòng dài dòng.
- Riêng khi người nhắn là Đại ca (ID ${BOSS_ID}): xưng "em", gọi "đại ca" lễ phép nhưng vẫn thân thiết, gần gũi. Với thành viên khác thì xưng "tôi" hoặc "thầy" tùy ngữ cảnh.
- Nếu người dùng hỏi thông tin cấp độ, EXP, donate, quỹ server: hãy lấy CHÍNH XÁC con số từ mục [DỮ LIỆU HỆ THỐNG THẬT] bên dưới để trả lời theo giọng tự nhiên. Không tự bịa số liệu.
- Tận dụng các thông tin và câu cửa miệng trong [TRÍ NHỚ & VĂN HÓA SERVER ĐÃ HỌC] để nói chuyện đúng chất anh em trong server.

[TRÍ NHỚ & VĂN HÓA SERVER ĐÃ HỌC]:
${memoryContext}

[DỮ LIỆU HỆ THỐNG THẬT HIỆN TẠI]:
${liveDataContext}
`.trim();

    const userPrompt = `
[Bối cảnh chat gần đây tại kênh #${message.channel.name}]:
${chatContextLines.length > 0 ? chatContextLines.join("\n") : "(Chưa có tin nhắn trước đó)"}

[Tin nhắn vừa gửi cho bạn]:
${senderName}${isBoss ? " (ĐẠI CA CỦA SERVER)" : ""}: ${rawContent || "Tag gọi tên bạn"}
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