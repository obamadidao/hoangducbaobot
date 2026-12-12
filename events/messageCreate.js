const { handleAntiRaid } = require("../utils/antiraid");
const { handleStickyMessage } = require("../utils/stickyManager");
const { handleBossFirstMessage } = require("../utils/dailyGreetings");
const { trackMessageForFame, handleGuildBoostMessage } = require("../utils/levelManager");
const { handleFundChannelMessage } = require("../utils/fundManager");
const { handleAiConversation } = require("../utils/aiChat");

const HOANG_DE_ROLE = "1206317832674086944";

module.exports = {
    name: "messageCreate",
    async execute(message, client) {
        if (!message.guild) return;

        // 0. Kiểm tra tin nhắn hệ thống Boost Server (+40 EXP Cống hiến / boost)
        if (message.system) {
            await handleGuildBoostMessage(message);
        }

        // 1. Bảo vệ Anti-Raid & Bẫy kênh (chỉ kiểm tra tin nhắn của người dùng)
        if (!message.author.bot && !message.system) {
            const isSpamIntercepted = await handleAntiRaid(message, client, HOANG_DE_ROLE);
            if (isSpamIntercepted === true) return;

            // 2. Chào Đại ca ở tin nhắn đầu tiên trong ngày tại kênh Chat chung
            await handleBossFirstMessage(message);

            // 3. Tích lũy tin nhắn cộng điểm Danh vọng (10 tin = +1 EXP)
            await trackMessageForFame(message);

            // 4. AI Chatbot hội thoại & học văn hóa server khi được tag hoặc reply
            await handleAiConversation(message, client);
        }

        // 5. Giữ bảng QR Donate luôn nằm ở cuối kênh QR
        handleFundChannelMessage(message, client);

        // 6. Đẩy tin nhắn ghim xuống cuối kênh (bao gồm cả khi bot khác nhắn tin)
        await handleStickyMessage(message, client);
    }
};