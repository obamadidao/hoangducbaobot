const fs = require("fs");
const path = require("path");

// ==========================================
// CẤU HÌNH ID KÊNH, ROLE & ĐẠI CA
// ==========================================
const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560"; // Kênh Chat chung
const MY_NU_ROLE_ID = "1206357280937873489";           // Role @Mỹ nữ
const BOSS_USER_ID = "678183931274854410";             // Đại ca phuc1311_

// Ưu tiên lưu vào ổ đĩa Volume của Railway (/data) để không bị reset khi deploy lại code
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const STATE_FILE_PATH = path.join(DATA_DIR, "daily_greetings.json");

// ==========================================
// KHO CÂU CHÚC BUỔI SÁNG (7:00 GIỜ VN)
// ==========================================
const MORNING_MESSAGES = [
    "Chúc các <@&1206357280937873489> của tôi một ngày mới thật tươi đẹp nhé ☀️🌸",
    "Dậy đi các <@&1206357280937873489> ơi! Mặt trời lên tới đỉnh đầu rồi, dậy xinh đẹp tiếp nào 🌞✨",
    "Sáng rồi sáng rồi! Chúc hội <@&1206357280937873489> hôm nay đi làm không kẹt xe, đi học không bị gọi lên bảng, lúc nào cũng rạng rỡ nhé 💖",
    "Báo thức chạy bằng cơm xin kính chào các <@&1206357280937873489>! Chúc một ngày năng lượng tràn đầy và ví tiền lúc nào cũng rủng rỉnh 💸🌷",
    "Chào buổi sáng các <@&1206357280937873489> siêu cấp vũ trụ! Hôm nay nhớ ăn sáng đầy đủ để còn có sức xinh đẹp nhé 🥐☕",
    "7h sáng rồi các công chúa <@&1206357280937873489> ơi, dậy nhận vitamin tích cực và một ngày suôn sẻ từ Thầy nào ✨💐",
    "Chúc các <@&1206357280937873489> ngày mới vui vẻ, ai đang buồn ngủ thì rửa mặt cái cho tỉnh táo để còn tỏa sáng nha 🌤️💫",
    "Ting ting! Đơn hàng 'Một ngày mới thật nhiều niềm vui và may mắn' đã được giao tới cho toàn thể <@&1206357280937873489> 🎁💕",
    "Hôm nay trời xanh mây trắng, chúc các <@&1206357280937873489> của server mình làm gì cũng thắng, gặp ai cũng thương 🌈🥰",
    "Dậy thôi các <@&1206357280937873489> ơi! Đừng nướng nữa khét rồi, chúc các chị em một ngày bình an và nhiều tiếng cười nhé 😆🌻",
    "Chào buổi sáng các <@&1206357280937873489>! Chúc hôm nay nhan sắc thăng hạng, deadline tự động biến mất, niềm vui tự tìm tới cửa 💅✨",
    "Một ngày mới lại bắt đầu, chúc hội <@&1206357280937873489> luôn giữ được nụ cười tỏa nắng trên môi từ sáng tới tối nha ☀️😊",
    "Alo alo, tổng đài dễ thương xin gửi lời chúc ngày mới tốt lành và ngọt ngào nhất tới các <@&1206357280937873489> 📞🍓",
    "Chúc các <@&1206357280937873489> hôm nay gặp toàn chuyện lành, trà sữa uống không mập, ngủ dậy tóc tự vào nếp 🧋💁‍♀️",
    "Sáng sớm tinh mơ, chúc các <@&1206357280937873489> một ngày mới thật nhiều may mắn, làm việc nhẹ nhàng mà thành công rực rỡ 🌟🌷",
    "Dậy đi mấy bà ơi! Mặt trời còn phải ghen tị với độ xinh đẹp của các <@&1206357280937873489> sáng nay đó 😎☀️",
    "Chúc các <@&1206357280937873489> khởi đầu ngày mới tràn ngập yêu thương, tâm hồn phơi phới và gặp nhiều điều bất ngờ thú vị 🎀🌸",
    "7h00 rồi! Xin mời các <@&1206357280937873489> bước xuống giường với thần thái tự tin nhất để chinh phục ngày hôm nay nào 👑✨",
    "Chào buổi sáng hội chị em <@&1206357280937873489>! Chúc cả nhà hôm nay tâm trạng luôn vui vẻ, mọi việc hanh thông từ A đến Z 🍀💐",
    "Gửi ngàn tia nắng ấm áp tới các <@&1206357280937873489> của server! Chúc một ngày mới dịu dàng và thật nhiều niềm vui nha 🌤️💗",
    "Bip bip! Đã đến giờ nạp năng lượng tích cực cho các <@&1206357280937873489>, chúc chị em một ngày làm việc và học tập thật hiệu quả 🚀🌼"
];

// ==========================================
// KHO CÂU CHÚC NGỦ NGON (23:00 GIỜ VN)
// ==========================================
const NIGHT_MESSAGES = [
    "Chúc các <@&1206357280937873489> của tôi ngủ ngon và mơ thật đẹp nhé 🌙✨",
    "Khuya rồi ngủ đi công chúa <@&1206357280937873489> của tôi ơi, thức khuya là mau già lắm đó nha 👑💤",
    "23h rồi các <@&1206357280937873489> ơi! Cất điện thoại xuống, đắp chăn lên và đi ngủ để bảo vệ nhan sắc nào 🛌🌸",
    "Thông báo khẩn: Đã đến giờ đi ngủ dành cho các <@&1206357280937873489>! Ai còn lướt TikTok coi chừng mai mắt gấu trúc nha 🐼🌙",
    "Chúc hội <@&1206357280937873489> một giấc ngủ thật sâu, gác lại mọi âu lo hôm nay để mai thức dậy thật rạng rỡ 💫🌷",
    "Khuya rồi các <@&1206357280937873489> đẹp gái ơi, đi ngủ sớm cho da đẹp dáng xinh, chuyện gì khó để ngày mai tính tiếp nha 😴💖",
    "Đêm đã về khuya, chúc các <@&1206357280937873489> ngủ ngon như mèo con và có những giấc mơ ngọt ngào nhất 🐱🌟",
    "Tắt đèn đi ngủ thôi các <@&1206357280937873489> ơi! Đừng suy nghĩ lung tung nữa, chúc cả nhà một đêm bình yên 🌌💤",
    "23:00 rồi! Xin mời các tiểu thư <@&1206357280937873489> lên giường đi ngủ, nghiêm cấm hành vi cày game hay cày phim quá giờ 🚫📱",
    "Chúc các <@&1206357280937873489> ngủ thật ngon, mơ thấy crush tỏ tình hoặc mơ thấy trúng độc đắc nhé 💭💸",
    "Hôm nay các <@&1206357280937873489> đã vất vả rồi, giờ thì thả lỏng cơ thể và đánh một giấc tới sáng nha 🛌✨",
    "Alo alo, chị Hằng nhắc các <@&1206357280937873489> đi ngủ sớm kẻo lỡ chuyến tàu vào thế giới giấc mơ đẹp đó 🌕🚂",
    "Khuya rồi ngủ đi các <@&1206357280937873489> ơi, thức đêm không làm bạn giàu lên đâu nhưng ngủ sớm chắc chắn làm bạn xinh hơn 💅😴",
    "Gửi một cái ôm ấm áp và lời chúc ngủ ngon nhất tới toàn thể <@&1206357280937873489> của server mình đêm nay 🧸🌙",
    "Chúc các <@&1206357280937873489> đêm nay ngủ không mộng mị, chăn ấm nệm êm, sáng mai dậy tràn đầy sức sống 🌼💤",
    "23h đêm rồi, hội <@&1206357280937873489> mau đi ngủ đi thôi, để cho điện thoại nó nghỉ ngơi với chứ 😆🔋",
    "Chúc các <@&1206357280937873489> một đêm an lành, nhắm mắt lại là thấy toàn điều vui vẻ và hạnh phúc nhé 🌟💕",
    "Khuya rồi đó các nàng thơ <@&1206357280937873489> ơi! Đi ngủ thôi nào, chúc chị em ngủ ngon và mơ đẹp nha 🎀🌙",
    "Lệnh giới nghiêm lúc 23h chính thức bắt đầu! Yêu cầu các <@&1206357280937873489> lập tức lên giường đắp chăn đi ngủ 🫡🛌",
    "Đêm khuya thanh vắng, chúc các <@&1206357280937873489> ngủ thật ngon giấc, mọi muộn phiền theo gió bay đi hết 🍃✨",
    "Chúc các <@&1206357280937873489> ngủ ngon nhé! Hẹn gặp lại hội chị em xinh đẹp vào 7h sáng mai ☀️💤"
];

let isGreetingBoss = false;

function readState() {
    try {
        if (fs.existsSync(STATE_FILE_PATH)) {
            return JSON.parse(fs.readFileSync(STATE_FILE_PATH, "utf8"));
        }
    } catch (err) {
        console.error("⚠️ Lỗi đọc daily_greetings.json:", err);
    }
    return {
        lastMorningDate: "",
        lastMorningIndex: -1,
        lastNightDate: "",
        lastNightIndex: -1,
        lastBossCycleKey: ""
    };
}

function writeState(state) {
    try {
        fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(state, null, 2), "utf8");
    } catch (err) {
        console.error("❌ Lỗi ghi daily_greetings.json:", err);
    }
}

function getVietnamTimeInfo(offsetMs = 0, baseTimestamp = Date.now()) {
    const targetDate = new Date(baseTimestamp + offsetMs);
    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    });

    const parts = formatter.formatToParts(targetDate);
    const getPart = (type) => parts.find(p => p.type === type)?.value || "00";

    const year = getPart("year");
    const month = getPart("month");
    const day = getPart("day");
    const hour = Number(getPart("hour")) % 24;
    const minute = Number(getPart("minute"));

    return {
        dateKey: `${year}-${month}-${day}`,
        hour,
        minute
    };
}

function pickRandomDifferent(list, lastIndex) {
    if (list.length <= 1) return { text: list[0], index: 0 };
    let idx = Math.floor(Math.random() * list.length);
    if (idx === lastIndex) {
        idx = (idx + 1) % list.length;
    }
    return { text: list[idx], index: idx };
}

// ==========================================
// 1. BỘ LẬP LỊCH CHÚC BUỔI SÁNG (7:00) & NGỦ NGON (23:00)
// ==========================================
function startDailyGreetingScheduler(client) {
    const checkAndSend = async () => {
        const { dateKey, hour, minute } = getVietnamTimeInfo(0);
        const state = readState();

        if (hour === 7 && minute <= 2 && state.lastMorningDate !== dateKey) {
            const channel = await client.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);
            if (channel && channel.isTextBased()) {
                const { text, index } = pickRandomDifferent(MORNING_MESSAGES, state.lastMorningIndex);
                await channel.send({
                    content: text,
                    allowedMentions: { roles: [MY_NU_ROLE_ID] }
                }).catch(err => console.error("❌ Lỗi gửi chúc buổi sáng:", err));

                state.lastMorningDate = dateKey;
                state.lastMorningIndex = index;
                writeState(state);
            }
        }

        if (hour === 23 && minute <= 2 && state.lastNightDate !== dateKey) {
            const channel = await client.channels.fetch(GENERAL_CHAT_CHANNEL_ID).catch(() => null);
            if (channel && channel.isTextBased()) {
                const { text, index } = pickRandomDifferent(NIGHT_MESSAGES, state.lastNightIndex);
                await channel.send({
                    content: text,
                    allowedMentions: { roles: [MY_NU_ROLE_ID] }
                }).catch(err => console.error("❌ Lỗi gửi chúc ngủ ngon:", err));

                state.lastNightDate = dateKey;
                state.lastNightIndex = index;
                writeState(state);
            }
        }
    };

    checkAndSend();
    setInterval(checkAndSend, 20 * 1000);
}

// ==========================================
// 2. CHÀO ĐẠI CA Ở TIN NHẮN ĐẦU TIÊN TRONG CHU KỲ NGÀY (02:00 HÔM NAY -> 01:59 HÔM SAU)
// ==========================================
async function handleBossFirstMessage(message) {
    if (!message.guild || message.author.bot) return false;
    if (message.author.id !== BOSS_USER_ID) return false;
    if (message.channel.id !== GENERAL_CHAT_CHANNEL_ID) return false;
    if (isGreetingBoss) return false;

    const { hour } = getVietnamTimeInfo(0);
    const { dateKey: bossCycleKey } = getVietnamTimeInfo(-2 * 60 * 60 * 1000);

    const state = readState();
    const recordedKey = state.lastBossCycleKey || state.lastBossGreetDate || "";

    if (recordedKey === bossCycleKey) return false;

    isGreetingBoss = true;
    try {
        // Lớp bảo vệ kép: Kiểm tra 25 tin nhắn gần nhất trong kênh xem bot đã chào đại ca trong chu kỳ này chưa
        const recentMessages = await message.channel.messages.fetch({ limit: 25 }).catch(() => null);
        if (recentMessages) {
            const alreadyGreetedInChat = recentMessages.some(msg => {
                if (msg.author?.id !== message.client.user.id) return false;
                if (!msg.content.includes(`<@${BOSS_USER_ID}>`)) return false;
                if (!msg.content.includes("đại ca")) return false;
                const msgCycle = getVietnamTimeInfo(-2 * 60 * 60 * 1000, msg.createdTimestamp).dateKey;
                return msgCycle === bossCycleKey;
            });

            if (alreadyGreetedInChat) {
                state.lastBossCycleKey = bossCycleKey;
                writeState(state);
                return false;
            }
        }

        state.lastBossCycleKey = bossCycleKey;
        writeState(state);

        let greetingText = "";
        if (hour >= 18 && hour < 23) {
            greetingText = `Chúc đại ca <@${BOSS_USER_ID}> buổi tối vui vẻ`;
        } else if (hour >= 23 || hour < 2) {
            greetingText = `Đại ca <@${BOSS_USER_ID}> chưa ngủ hả đại ca`;
        } else {
            greetingText = `Em chào đại ca <@${BOSS_USER_ID}>, chúc đại ca một ngày tốt lành 😘`;
        }

        await message.reply({
            content: greetingText,
            allowedMentions: {
                users: [BOSS_USER_ID],
                repliedUser: true
            }
        });
        return true;
    } catch (err) {
        console.error("❌ Lỗi chào đại ca:", err);
        return false;
    } finally {
        isGreetingBoss = false;
    }
}

module.exports = {
    startDailyGreetingScheduler,
    handleBossFirstMessage
};