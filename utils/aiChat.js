const {
    TRAINING_CHANNEL_ID,
    MEMORY_CHANNEL_ID,
    GENERAL_CHAT_CHANNEL_ID,
    BOSS_ID,
    HOANG_DE_ROLE_ID,
    MY_NU_ROLE_ID,
    NAM_NHAN_ROLE_ID
} = require("./ai/config");
const { askGeminiWithTools } = require("./ai/geminiClient");
const {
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
} = require("./ai/memoryCulture");
const {
    recordMemberTraffic,
    buildFullServerKnowledge,
    isSummaryRequest,
    buildChannelDigest
} = require("./ai/serverKnowledge");
const {
    handleVoiceLockEnforcement,
    getGeminiToolDeclarations,
    executeFunctionCalls
} = require("./ai/actionExecutor");

const userCooldowns = new Map();

function resolveMentionsForMemory(text, guild) {
    return text.replace(/<@!?(\d+)>/g, (match, uid) => {
        const member = guild.members.cache.get(uid);
        const name = member?.displayName || member?.user?.globalName;
        return name ? `${name} (<@${uid}>)` : match;
    });
}

function buildPersonaRule({ isBoss, isHoangDe, isMyNu, isNamNhan, userId }) {
    if (isBoss) {
        return `Người nhắn là ĐẠI CA (ID:${BOSS_ID}). Mặc định xưng "em", gọi "đại ca" (gọn gàng, thân thiết, CẤM gọi bro). Nếu Đại ca có quy định gọi kiểu khác trong [TRÍ NHỚ TRAINING] thì gọi đúng theo ý Đại ca.`;
    }
    if (isHoangDe) {
        return `Người nhắn là ADMIN HOÀNG ĐẾ (ID:${userId}). Mặc định xưng "em", gọi "sếp" (ngắn gọn, nể trọng, CẤM gọi bro/ông/bà/trò). Nếu trong [TRÍ NHỚ TRAINING] họ yêu cầu gọi bằng tên/danh xưng khác, BẮT BUỘC gọi đúng danh xưng đó.`;
    }
    if (isMyNu) return `Người nhắn có role @Mỹ nữ. Bắt buộc xưng "tớ", gọi người nhắn là "cậu" (tự nhiên, dễ thương, ngắn gọn).`;
    if (isNamNhan) return `Người nhắn có role @Nam nhân. Bắt buộc xưng "thầy", gọi người nhắn là "trò" (nhây nhẹ, hài hước kiểu thầy trò).`;
    return `Xưng "tôi" hoặc "thầy", gọi người nhắn là "ông", "bà" hoặc "bro" cực kỳ thoải mái như bạn bè cùng server.`;
}

async function handleAiConversation(message, client) {
    if (!message.guild || message.author.bot || message.system) return false;

    if (message.channel.id === MEMORY_CHANNEL_ID) {
        pushMemoryCache(message.content.trim());
        return false;
    }

    if (message.channel.id !== TRAINING_CHANNEL_ID) observeServerCulture(message);
    if (message.mentions.everyone) return false;

    const isMentioned = message.mentions.users.has(client.user.id);
    let isReplyingToBot = false;
    if (message.reference?.messageId) {
        const refMsg = message.channel.messages.cache.get(message.reference.messageId)
            || await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (refMsg?.author?.id === client.user.id) isReplyingToBot = true;
    }

    const now = Date.now();
    const currentStats = loadSlangStats();
    const isAmbientChime =
        message.channel.id === GENERAL_CHAT_CHANNEL_ID &&
        !isMentioned &&
        !isReplyingToBot &&
        message.content.trim().length >= 8 &&
        !message.content.startsWith("/") &&
        !message.content.includes("http") &&
        now >= currentStats.nextAmbientAllowedAt &&
        Math.random() < 0.008;

    if (!isMentioned && !isReplyingToBot && !isAmbientChime) return false;

    if (now - (userCooldowns.get(message.author.id) || 0) < 1200) return true;
    userCooldowns.set(message.author.id, now);

    if (!isMemoriesReady()) await syncMemoriesFromChannel(client);
    if (!isAmbientChime) message.channel.sendTyping().catch(() => {});

    const rawContent = message.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "").trim();
    const senderName = message.member?.displayName || message.author.globalName || message.author.username;
    const isBoss = message.author.id === BOSS_ID;
    const isHoangDe = isBoss || Boolean(message.member?.roles?.cache?.has(HOANG_DE_ROLE_ID));
    const isMyNu = Boolean(message.member?.roles?.cache?.has(MY_NU_ROLE_ID));
    const isNamNhan = Boolean(message.member?.roles?.cache?.has(NAM_NHAN_ROLE_ID));

    // 1. Ghi nhớ biệt danh riêng của Hoàng Đế hoặc dữ liệu training
    if (!isAmbientChime) {
        const customTitle = extractAdminNicknameRule(rawContent, isHoangDe);
        if (customTitle && await saveNewMemory(client, `👑 **[XƯNG HÔ ADMIN - ID:${message.author.id}]**: Khi nói chuyện với ${senderName} (<@${message.author.id}>), bắt buộc gọi họ là "${customTitle}".`)) {
            await message.reply({ content: isBoss ? `dạ rõ ${customTitle}, em nhớ rồi` : `ok ${customTitle}, em nhớ rồi`, allowedMentions: { repliedUser: false } }).catch(() => {});
            return true;
        }

        const trainingData = extractTrainingContent(rawContent);
        if (trainingData) {
            const resolvedData = resolveMentionsForMemory(trainingData, message.guild);
            if (await saveNewMemory(client, `📦 **[DATA - ${senderName} (ID:${message.author.id})]**: ${resolvedData}`)) {
                const ack = message.channel.id === TRAINING_CHANNEL_ID
                    ? `✅ Đã lưu vào kho dữ liệu:\n> ${resolvedData}`
                    : (isBoss ? "dạ rõ đại ca, em nhớ rồi" : isHoangDe ? "ok sếp, em nhớ rồi" : isMyNu ? "okela tớ nhớ rồi nha" : isNamNhan ? "ok trò, thầy nhớ rồi" : "ok nhớ rồi");
                await message.reply({ content: ack.slice(0, 1900), allowedMentions: { repliedUser: false } }).catch(() => {});
                return true;
            }
        }
    }

    const personaRule = buildPersonaRule({ isBoss, isHoangDe, isMyNu, isNamNhan, userId: message.author.id });
    const { slangList, userVibeSamples, recentAmbientReplies, crossChannelContext } = getLearnedSlangSummary(message.author.id);
    const memoryContext = getMemoriesText(65);

    // 2. Chế độ tóm tắt chat trong ngày chuẩn form gạch đầu dòng của Meta AI
    if (!isAmbientChime && isSummaryRequest(rawContent)) {
        const digest = await buildChannelDigest(message, rawContent);
        const res = await askGeminiWithTools({
            systemPrompt: `
Bạn là "Thầy" — AI tóm tắt diễn biến chat cho server Discord "${message.guild.name}" theo phong cách trực diện, thực tế của Meta AI trên Messenger.

QUY TẮC BẮT BUỘC:
1. Mở đầu bằng 1 dòng ngắn gọn (ví dụ: "Tóm tắt diễn biến #${digest.channelName} hôm nay:" hoặc gọi đại ca/sếp gọn 1 câu).
2. Chia thành 4 đến 7 gạch đầu dòng (\`•\`), mỗi gạch đầu dòng tóm tắt RIÊNG 1 chủ đề / sự việc nổi bật theo đúng thứ tự thời gian từ sáng đến tối.
3. Trong mỗi gạch đầu dòng, BẮT BUỘC **in đậm tên người tham gia** (ví dụ: **D**, **M**, **ezt**...), nêu rõ ai nói gì, phản ứng ra sao, có thả meme/ảnh hay cãi nhau gì.
4. TRUNG THỰC 100% VỚI LOG CHAT: Chỉ kể đúng những gì có trong đoạn chat, TUYỆT ĐỐI KHÔNG tự bịa thêm chi tiết, KHÔNG viết văn chương sến súa bay bổng ("cười bể bụng", "thong thả thưởng trà", "leng ka leng keng"...).
5. ${personaRule}
`.trim(),
            userPrompt: `[Người hỏi: ${senderName}]: "${rawContent}"\n\n[Nhật ký ${digest.totalCount} tin nhắn hôm nay của #${digest.channelName}]:\n${digest.transcript}`,
            maxTokens: 550,
            temperature: 0.45
        });
        if (!res?.text) return false;
        await message.reply({ content: res.text.replace(/[\s]*[:=]\){2,}\s*$/g, "").slice(0, 1900), allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
    }

    // 3. Hội thoại thường + Function Calling thông minh
    const fetched = await message.channel.messages.fetch({ limit: 6 }).catch(() => null);
    const channelContextLines = (fetched ? Array.from(fetched.values()).reverse() : [])
        .filter(m => m.id !== message.id && m.content)
        .slice(-5)
        .map(m => `${m.author.id === client.user.id ? "Thầy (Bạn)" : (m.member?.displayName || m.author.username)}: ${m.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "@Thầy").replace(/[:=]\){2,}/g, "").trim().slice(0, 120)}`);

    const targetUserIds = new Set([message.author.id]);
    message.mentions.users.forEach((u, id) => { if (id !== client.user.id && !u.bot) targetUserIds.add(id); });

    const isTrafficQuery = /(vào\s*server|out\s*server|rời\s*server|bay\s*màu|ai\s*vào|ai\s*out|ai\s*rời|thành\s*viên\s*mới|mem\s*mới|welcome|goodbye|chào\s*mừng|tạm\s*biệt)/i.test(rawContent);
    const fullKnowledge = await buildFullServerKnowledge(message.guild, targetUserIds, isTrafficQuery);

    const systemPrompt = `
Bạn là "Thầy" — một thành viên Gen Z thực thụ trong server Discord "${message.guild.name}", KHÔNG phải trợ lý ảo AI.
QUY TẮC:
- Nhắn CỰC NGẮN như người thật gõ phím (2-12 từ, tỉnh bơ, cộc lốc; riêng khi liệt kê danh sách vào/out server thì nêu đủ tên + giờ).
- CẤM TIỆT spam icon cười ":)))", "=)))", ":))", "=))", KHÔNG lặp lại "Chưa được khôn", KHÔNG kính ngữ sến súa ("ạ", "vâng ạ").
- ${personaRule}
- Tiếng lóng quen thuộc: ${slangList}. Vibe người đang nhắn: ${userVibeSamples}.
- BẮT BUỘC GỌI TOOL NGAY LẬP TỨC (không chỉ trả lời suông) khi:
  + Người dùng muốn xem avatar thành viên (\`show_user_avatar\`), avatar server (\`show_server_avatar\`), hoặc ảnh profile (\`send_profile_photo\`).
  + Hoàng Đế / Đại ca nhắc tới việc đổi chủ đề trang trí server / đổi icon kênh / trả về chủ đề mặc định (kể cả hỏi kiểu "đổi... được không", "thử đổi sang... đi") -> BẮT BUỘC gọi ngay \`change_server_theme\`. Nếu người thường nhờ thì từ chối phũ phàng.
  + Hoàng Đế / Đại ca ra lệnh xử lý thành viên -> BẮT BUỘC gọi \`moderate_member\`.

[TRÍ NHỚ TRAINING]:
${memoryContext}

[CHAT GẦN ĐÂY TOÀN SERVER]:
${crossChannelContext}

${fullKnowledge}
`.trim();

    const randomVibeAngle = AMBIENT_VIBES[Math.floor(Math.random() * AMBIENT_VIBES.length)];
    const avoidRepeat = recentAmbientReplies.length > 0 ? `\n- KHÔNG lặp lại các câu gần đây: ${recentAmbientReplies.map(r => `"${r}"`).join(", ")}.` : "";

    const userPrompt = isAmbientChime
        ? `[Bối cảnh #${message.channel.name}]:\n${channelContextLines.join("\n") || "(Trống)"}\n\n[Hóng chuyện ngẫu nhiên]: ${senderName} vừa nhắn "${rawContent}". Chen ngang 1 câu duy nhất (3-10 từ) theo hướng: **${randomVibeAngle}**. Tỉnh bơ, không ":)))", không "Chưa được khôn".${avoidRepeat}`
        : `[Chat #${message.channel.name}]:\n${channelContextLines.join("\n") || "(Trống)"}\n\n[Tin nhắn mới từ ${senderName} (ID:${message.author.id})]: ${rawContent || "Tag gọi tên"}`;

    const aiResult = await askGeminiWithTools({
        systemPrompt,
        userPrompt,
        tools: isAmbientChime ? [] : getGeminiToolDeclarations(isHoangDe),
        maxTokens: isTrafficQuery ? 320 : 160,
        temperature: isAmbientChime ? 0.95 : 0.78
    });
    if (!aiResult) return false;

    const toolOutput = await executeFunctionCalls(aiResult.functionCalls, {
        guild: message.guild,
        channel: message.channel,
        executorMember: message.member,
        isHoangDe,
        isBoss
    });

    let finalReplyText = aiResult.text.replace(/[\s]*[:=]\){2,}\s*$/g, "").trim();
    if (toolOutput.extraText) {
        finalReplyText = finalReplyText ? `${finalReplyText}\n${toolOutput.extraText}` : toolOutput.extraText;
    }

    if (!finalReplyText && !toolOutput.avatarCard && !toolOutput.photoUrl) return false;
    if (isAmbientChime) scheduleNextAmbientTime(finalReplyText);

    const replyPayload = { allowedMentions: { repliedUser: false } };
    if (finalReplyText) replyPayload.content = finalReplyText.slice(0, 1900);
    if (toolOutput.avatarCard) {
        replyPayload.embeds = toolOutput.avatarCard.embeds;
        replyPayload.components = toolOutput.avatarCard.components;
    } else if (toolOutput.photoUrl) {
        replyPayload.files = [{ attachment: toolOutput.photoUrl, name: "profile.png" }];
    }

    await message.reply(replyPayload).catch(() => {});
    return true;
}

module.exports = {
    syncMemoriesFromChannel,
    handleAiConversation,
    handleVoiceLockEnforcement,
    recordMemberTraffic
};