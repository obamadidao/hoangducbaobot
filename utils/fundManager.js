const express = require("express");
const fs = require("fs");
const path = require("path");
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    AttachmentBuilder
} = require("discord.js");
const { addContributionFromDonate } = require("./levelManager");

// ==========================================
// CẤU HÌNH TÀI KHOẢN NGÂN HÀNG NHẬN QUỸ (SEPAY)
// ==========================================
const BANK_BIN = "970432";                      // Mã BIN VPBank: 970432
const BANK_ACCOUNT_NO = "235934876";            // Số tài khoản VPBank của bạn
const BANK_ACCOUNT_NAME = "DUONG HOANG PHUC";   // Tên chủ tài khoản viết hoa không dấu

const FUND_CHANNEL_ID = "1580100895432122428";  // Kênh #💸donate
const DONATOR_ROLE_ID = "";                     // (Tùy chọn) ID Role Mạnh Thường Quân, để "" nếu không dùng
const SEPAY_API_KEY = "@Phuclamgiau200413";      // API Key khớp với cấu hình Webhook trên SePay

const FUND_FILE_PATH = path.join(__dirname, "..", "server_fund.json");

let isRefreshingSticky = false;
let stickyDebounceTimer = null;
let currentStickyMessageId = null;

function readFundData() {
    try {
        if (fs.existsSync(FUND_FILE_PATH)) {
            return JSON.parse(fs.readFileSync(FUND_FILE_PATH, "utf8"));
        }
    } catch (err) {
        console.error("⚠️ Lỗi đọc server_fund.json:", err);
    }
    return { stickyMessageId: null, processedTxIds: [], donors: {}, history: [] };
}

function writeFundData(data) {
    try {
        fs.writeFileSync(FUND_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
        console.error("❌ Lỗi ghi server_fund.json:", err);
    }
}

function buildVietQrUrl(userId = "", amount = 0) {
    const addInfo = encodeURIComponent(userId ? `QUY ${userId}` : "UNG HO SERVER");
    const accountName = encodeURIComponent(BANK_ACCOUNT_NAME);
    const amountParam = amount > 0 ? `&amount=${amount}` : "";
    return `https://img.vietqr.io/image/${BANK_BIN}-${BANK_ACCOUNT_NO}-compact2.png?addInfo=${addInfo}&accountName=${accountName}${amountParam}`;
}

// Đẩy bảng hướng dẫn & nút lấy QR xuống dưới cùng của kênh #💸donate
async function refreshFundStickyPanel(client) {
    if (isRefreshingSticky) return;
    isRefreshingSticky = true;

    try {
        const channel = await client.channels.fetch(FUND_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return;

        const data = readFundData();
        const savedStickyId = currentStickyMessageId || data.stickyMessageId;

        // Kiểm tra tin nhắn cuối cùng trong kênh: nếu đã chính là bảng Donate này rồi thì KHÔNG gửi lại
        const lastMessages = await channel.messages.fetch({ limit: 1 }).catch(() => null);
        const lastMsg = lastMessages?.first();
        if (lastMsg && lastMsg.id === savedStickyId) {
            return;
        }

        // Xóa bảng cũ nếu nó bị trôi lên trên
        if (savedStickyId) {
            const oldMsg = await channel.messages.fetch(savedStickyId).catch(() => null);
            if (oldMsg) {
                await oldMsg.delete().catch(() => null);
            }
        }

        const embed = new EmbedBuilder()
            .setColor("#0068FF")
            .setTitle("💎 ỦNG HỘ DUY TRÌ & PHÁT TRIỂN MÁY CHỦ")
            .setDescription(
                "Mọi đóng góp của các bạn đều được dùng để duy trì Bot, Server và tổ chức Event cho anh em!\n\n" +
                "📌 **Cách ủng hộ tự động 24/7:**\n" +
                "1. Bấm nút **📲 Lấy mã QR cá nhân** bên dưới để lấy mã QR có sẵn ID của bạn.\n" +
                "2. Mở **ZaloPay**, **MoMo** hoặc **App Ngân hàng** bất kỳ, quét mã QR hiện ra (giữ nguyên nội dung chuyển khoản).\n" +
                "3. Ngay khi chuyển thành công, Bot sẽ tự động gửi lời cảm ơn bạn tại đây!"
            )
            .setFooter({ text: "Hệ thống tự động 24/7 • Hỗ trợ ZaloPay, MoMo & mọi Ngân hàng" });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId("btn_get_donate_qr")
                .setLabel("📲 Lấy mã QR cá nhân")
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId("btn_top_donors")
                .setLabel("🏆 Bảng Vàng Mạnh Thường Quân")
                .setStyle(ButtonStyle.Secondary)
        );

        const newMsg = await channel.send({ embeds: [embed], components: [row] });
        currentStickyMessageId = newMsg.id;
        data.stickyMessageId = newMsg.id;
        writeFundData(data);
    } catch (err) {
        console.error("❌ Lỗi cập nhật Sticky QR:", err);
    } finally {
        isRefreshingSticky = false;
    }
}

// Chỉ đẩy bảng QR xuống đáy khi có NGƯỜI DÙNG nhắn tin mới vào kênh (bỏ qua tin nhắn của Bot)
function handleFundChannelMessage(message, client) {
    if (!message.guild || message.channel.id !== FUND_CHANNEL_ID) return;
    if (message.author?.bot) return;

    if (stickyDebounceTimer) clearTimeout(stickyDebounceTimer);
    stickyDebounceTimer = setTimeout(() => {
        refreshFundStickyPanel(client);
    }, 2000);
}

// ==========================================
// SERVER WEBHOOK NHẬN DỮ LIỆU TỪ SEPAY (CLOUD 24/7)
// ==========================================
function startFundWebhookServer(client) {
    const app = express();
    app.use(express.json());

    app.get("/", (req, res) => res.send("Bot Donate SePay Webhook is running 24/7!"));

    app.post("/webhook/sepay", async (req, res) => {
        try {
            // 1. Kiểm tra API Key bảo mật từ SePay (Header: Authorization: Apikey <SEPAY_API_KEY>)
            const authHeader = req.headers["authorization"] || "";
            if (SEPAY_API_KEY && authHeader !== `Apikey ${SEPAY_API_KEY}`) {
                return res.status(403).json({ success: false, message: "Invalid API Key" });
            }

            const payload = req.body;
            // Chỉ xử lý giao dịch tiền VÀO ("in")
            if (payload.transferType !== "in") {
                return res.status(200).json({ success: true, ignored: "not incoming transfer" });
            }

            const txId = String(payload.id || "");
            const amount = Number(payload.transferAmount) || 0;
            const content = String(payload.content || payload.description || "");

            if (amount < 1000) {
                return res.status(200).json({ success: true, ignored: "amount too small" });
            }

            // Bóc tách ID Discord từ nội dung chuyển khoản dạng "QUY 678183931274854410"
            const userMatch = content.match(/QUY\s*([0-9]{17,20})/i);
            const userId = userMatch ? userMatch[1] : null;

            // Bỏ qua hoàn toàn giao dịch cá nhân không có mã QUY <ID Discord>
            if (!userId) {
                return res.status(200).json({ success: true, ignored: "personal transfer without QUY tag" });
            }

            const fundData = readFundData();
            if (!Array.isArray(fundData.processedTxIds)) fundData.processedTxIds = [];

            // Chống xử lý trùng lặp nếu SePay gửi lại webhook
            if (txId && fundData.processedTxIds.includes(txId)) {
                return res.status(200).json({ success: true, ignored: "duplicate transaction" });
            }
            if (txId) {
                fundData.processedTxIds.push(txId);
                if (fundData.processedTxIds.length > 500) {
                    fundData.processedTxIds = fundData.processedTxIds.slice(-500);
                }
            }

            fundData.donors[userId] = (fundData.donors[userId] || 0) + amount;
            fundData.history.push({
                txId,
                userId,
                amount,
                content: content.slice(0, 150),
                time: new Date().toISOString()
            });
            writeFundData(fundData);

            const channel = await client.channels.fetch(FUND_CHANNEL_ID).catch(() => null);

            // 2. Cộng âm thầm điểm Cống hiến (1.000đ = +1 EXP; nếu nhảy cấp mới hiện thông báo ở voice/chat chung)
            if (channel?.guild) {
                await addContributionFromDonate(channel.guild, userId, amount);
            }

            // 3. Gửi lời cảm ơn vào kênh #💸donate và đẩy bảng hướng dẫn xuống dưới cùng
            if (channel && channel.isTextBased()) {
                const thankEmbed = new EmbedBuilder()
                    .setColor("#00C853")
                    .setTitle("💖 CẢM ƠN ĐÓNG GÓP CHO SERVER!")
                    .setDescription(
                        `Xin chân thành cảm ơn <@${userId}> đã donate **${amount.toLocaleString("vi-VN")} VNĐ** cho máy chủ!`
                    )
                    .setTimestamp();

                const user = await client.users.fetch(userId).catch(() => null);
                if (user) thankEmbed.setThumbnail(user.displayAvatarURL({ dynamic: true }));

                if (DONATOR_ROLE_ID) {
                    const member = await channel.guild.members.fetch(userId).catch(() => null);
                    if (member && !member.roles.cache.has(DONATOR_ROLE_ID)) {
                        await member.roles.add(DONATOR_ROLE_ID).catch(() => null);
                    }
                }

                await channel.send({
                    content: `🎉 Cảm ơn <@${userId}> đã donate **${amount.toLocaleString("vi-VN")} VNĐ** ủng hộ server!`,
                    embeds: [thankEmbed],
                    allowedMentions: { users: [userId] }
                });

                await refreshFundStickyPanel(client);
            }

            return res.status(200).json({ success: true, amount, userId });
        } catch (err) {
            console.error("❌ Lỗi xử lý webhook SePay:", err);
            return res.status(500).json({ success: false, message: "Internal Server Error" });
        }
    });

    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        console.log(`🌐 Cổng Webhook SePay 24/7 đang lắng nghe tại Port ${PORT}`);
    });
}

async function handleFundButtonInteraction(interaction) {
    if (!interaction.isButton()) return false;

    if (interaction.customId === "btn_get_donate_qr") {
        await interaction.deferReply({ flags: 64 });

        const qrUrl = buildVietQrUrl(interaction.user.id);
        const qrEmbed = new EmbedBuilder()
            .setColor("#0068FF")
            .setTitle("📲 MÃ QR ỦNG HỘ CÁ NHÂN CỦA BẠN")
            .setDescription(
                `Chào <@${interaction.user.id}>, hãy dùng **ZaloPay**, **MoMo** hoặc **App Ngân hàng** quét mã dưới đây:\n\n` +
                `🏦 **Ngân hàng:** VPBank — STK: \`${BANK_ACCOUNT_NO}\` (${BANK_ACCOUNT_NAME})\n` +
                `📝 **Nội dung chuyển khoản (bắt buộc):** \`QUY ${interaction.user.id}\`\n` +
                `⚠️ *Giữ nguyên nội dung chuyển khoản để bot tự động nhận diện và cộng điểm Cống hiến!*`
            )
            .setFooter({ text: "Tin nhắn này chỉ mình bạn nhìn thấy" });

        try {
            const response = await fetch(qrUrl);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const arrayBuffer = await response.arrayBuffer();
            const qrAttachment = new AttachmentBuilder(Buffer.from(arrayBuffer), { name: "qr-donate.png" });

            qrEmbed.setImage("attachment://qr-donate.png");
            await interaction.editReply({ embeds: [qrEmbed], files: [qrAttachment] });
        } catch (err) {
            console.error("❌ Lỗi tải ảnh VietQR:", err);
            await interaction.editReply({
                content: "⚠️ Không tải được ảnh QR tự động, bạn vui lòng chuyển khoản thủ công theo thông tin bên dưới nhé:",
                embeds: [qrEmbed]
            });
        }
        return true;
    }

    if (interaction.customId === "btn_top_donors") {
        const data = readFundData();
        const sorted = Object.entries(data.donors)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 10);

        const listText = sorted.length > 0
            ? sorted.map(([uid, total], idx) => `**#${idx + 1}** — <@${uid}>: \`${total.toLocaleString("vi-VN")} VNĐ\``).join("\n")
            : "*Chưa có dữ liệu đóng góp nào.*";

        const topEmbed = new EmbedBuilder()
            .setColor("#FFD700")
            .setTitle("🏆 TOP 10 MẠNH THƯỜNG QUÂN CỦA SERVER")
            .setDescription(listText)
            .setTimestamp();

        await interaction.reply({ embeds: [topEmbed], flags: 64 });
        return true;
    }

    return false;
}

module.exports = {
    startFundWebhookServer,
    refreshFundStickyPanel,
    handleFundChannelMessage,
    handleFundButtonInteraction
};