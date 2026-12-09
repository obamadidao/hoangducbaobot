const express = require("express");
const fs = require("fs");
const fsp = require("fs").promises;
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
const BANK_ACCOUNT_NO = "235934876";            // Số tài khoản VPBank
const BANK_ACCOUNT_NAME = "DUONG HOANG PHUC";   // Tên chủ tài khoản viết hoa không dấu

const FUND_CHANNEL_ID = "1580100895432122428";  // Kênh #💸donate
const DONATOR_ROLE_ID = "";                     // ID Role Mạnh Thường Quân (để "" nếu không dùng)
const SEPAY_API_KEY = "@Phuclamgiau200413";      // API Key Webhook SePay

// Tự động ưu tiên lưu dữ liệu vào ổ đĩa Volume của Railway để không bao giờ mất lịch sử
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, ".."));
const FUND_FILE_PATH = path.join(DATA_DIR, "server_fund.json");
const PANEL_TITLE = "💎 ỦNG HỘ DUY TRÌ & PHÁT TRIỂN MÁY CHỦ";

let isRefreshingSticky = false;
let stickyDebounceTimer = null;
let cachedStickyId = null;

// Cache ảnh QR trên RAM (tối đa 100 ảnh gần nhất) để phản hồi tức thì 0.1s
const qrImageCache = new Map();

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

async function writeFundData(data) {
    try {
        await fsp.writeFile(FUND_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
        console.error("❌ Lỗi ghi server_fund.json:", err);
    }
}

function buildVietQrUrl(userId = "", amount = 0) {
    const des = encodeURIComponent(userId ? `QUY ${userId}` : "UNG HO SERVER");
    const amountParam = amount > 0 ? `&amount=${amount}` : "";
    return `https://qr.sepay.vn/img?acc=${BANK_ACCOUNT_NO}&bank=VPBank&template=compact${amountParam}&des=${des}`;
}

async function getQrAttachment(userId, amount = 0) {
    const cacheKey = `${userId}_${amount}`;
    if (qrImageCache.has(cacheKey)) {
        return new AttachmentBuilder(qrImageCache.get(cacheKey), { name: "qr-donate.png" });
    }

    const qrUrl = buildVietQrUrl(userId, amount);
    const response = await fetch(qrUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const buffer = Buffer.from(await response.arrayBuffer());
    if (qrImageCache.size >= 100) {
        const firstKey = qrImageCache.keys().next().value;
        qrImageCache.delete(firstKey);
    }
    qrImageCache.set(cacheKey, buffer);

    return new AttachmentBuilder(buffer, { name: "qr-donate.png" });
}

function buildUserQrPayload(userId, amount = 0) {
    const amountText = amount > 0
        ? `💰 **Số tiền đã chọn:** \`${amount.toLocaleString("vi-VN")} VNĐ\`\n`
        : `💰 **Số tiền:** *Tùy tâm (nhập trên app ngân hàng)*\n`;

    const embed = new EmbedBuilder()
        .setColor("#0068FF")
        .setTitle("📲 MÃ QR ỦNG HỘ CÁ NHÂN CỦA BẠN")
        .setDescription(
            `Chào <@${userId}>, hãy dùng **ZaloPay**, **MoMo** hoặc **App Ngân hàng** quét mã dưới đây:\n\n` +
            `🏦 **Ngân hàng:** VPBank — STK: \`${BANK_ACCOUNT_NO}\` (${BANK_ACCOUNT_NAME})\n` +
            amountText +
            `📝 **Nội dung chuyển khoản (bắt buộc):** \`QUY ${userId}\`\n` +
            `⚠️ *Giữ nguyên nội dung chuyển khoản để bot tự động nhận diện và cộng điểm Cống hiến!*`
        )
        .setFooter({ text: "Chọn nhanh mệnh giá bên dưới để tạo QR điền sẵn số tiền • Chỉ mình bạn thấy" });

    const amountRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("btn_qr_amt_10000")
            .setLabel("10.000đ")
            .setStyle(amount === 10000 ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId("btn_qr_amt_20000")
            .setLabel("20.000đ")
            .setStyle(amount === 20000 ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId("btn_qr_amt_50000")
            .setLabel("50.000đ")
            .setStyle(amount === 50000 ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId("btn_qr_amt_100000")
            .setLabel("100.000đ")
            .setStyle(amount === 100000 ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId("btn_qr_amt_0")
            .setLabel("Tùy ý")
            .setStyle(amount === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );

    return { embed, amountRow };
}

// Đẩy bảng hướng dẫn xuống cuối kênh thông minh (tiết kiệm API Discord)
async function refreshFundStickyPanel(client, forceClean = false) {
    if (isRefreshingSticky) return;
    isRefreshingSticky = true;

    try {
        const channel = await client.channels.fetch(FUND_CHANNEL_ID).catch(() => null);
        if (!channel || !channel.isTextBased()) return;

        // Lần đầu khởi động (forceClean) hoặc chưa có cache -> quét 15 tin nhắn để dọn sạch bảng trùng
        if (forceClean || !cachedStickyId) {
            const recentMessages = await channel.messages.fetch({ limit: 15 }).catch(() => null);
            const existingPanels = [];

            if (recentMessages) {
                for (const msg of recentMessages.values()) {
                    if (msg.author?.id === client.user.id && msg.embeds?.[0]?.title === PANEL_TITLE) {
                        existingPanels.push(msg);
                    }
                }
            }

            const latestMsg = recentMessages?.first();
            if (existingPanels.length === 1 && latestMsg && latestMsg.id === existingPanels[0].id) {
                cachedStickyId = existingPanels[0].id;
                return;
            }

            for (const oldPanel of existingPanels) {
                await oldPanel.delete().catch(() => null);
            }
        } else {
            // Đã có cache -> chỉ kiểm tra đúng tin nhắn cuối cùng trong kênh
            if (channel.lastMessageId === cachedStickyId) return;

            const oldMsg = await channel.messages.fetch(cachedStickyId).catch(() => null);
            if (oldMsg) await oldMsg.delete().catch(() => null);
        }

        const embed = new EmbedBuilder()
            .setColor("#0068FF")
            .setTitle(PANEL_TITLE)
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
        cachedStickyId = newMsg.id;

        const data = readFundData();
        data.stickyMessageId = newMsg.id;
        await writeFundData(data);
    } catch (err) {
        console.error("❌ Lỗi cập nhật Sticky QR:", err);
    } finally {
        isRefreshingSticky = false;
    }
}

function handleFundChannelMessage(message, client) {
    if (!message.guild || message.channel.id !== FUND_CHANNEL_ID) return;
    if (message.author?.bot) return;

    if (stickyDebounceTimer) clearTimeout(stickyDebounceTimer);
    stickyDebounceTimer = setTimeout(() => {
        refreshFundStickyPanel(client, false);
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
            const authHeader = req.headers["authorization"] || "";
            if (SEPAY_API_KEY && authHeader !== `Apikey ${SEPAY_API_KEY}`) {
                return res.status(403).json({ success: false, message: "Invalid API Key" });
            }

            const payload = req.body;
            if (payload.transferType !== "in") {
                return res.status(200).json({ success: true, ignored: "not incoming transfer" });
            }

            const txKey = String(payload.referenceCode || payload.id || "");
            const amount = Number(payload.transferAmount) || 0;
            const content = String(payload.content || payload.description || "");

            if (amount < 1000) {
                return res.status(200).json({ success: true, ignored: "amount too small" });
            }

            const userMatch = content.match(/QUY\s*([0-9]{17,20})/i);
            const userId = userMatch ? userMatch[1] : null;

            if (!userId) {
                return res.status(200).json({ success: true, ignored: "personal transfer without QUY tag" });
            }

            const fundData = readFundData();
            if (!Array.isArray(fundData.processedTxIds)) fundData.processedTxIds = [];

            if (txKey && fundData.processedTxIds.includes(txKey)) {
                return res.status(200).json({ success: true, ignored: "duplicate transaction" });
            }
            if (txKey) {
                fundData.processedTxIds.push(txKey);
                if (fundData.processedTxIds.length > 500) {
                    fundData.processedTxIds = fundData.processedTxIds.slice(-500);
                }
            }

            fundData.donors[userId] = (fundData.donors[userId] || 0) + amount;
            fundData.history.push({
                txId: txKey,
                userId,
                amount,
                content: content.slice(0, 150),
                time: new Date().toISOString()
            });
            await writeFundData(fundData);

            const channel = await client.channels.fetch(FUND_CHANNEL_ID).catch(() => null);

            if (channel?.guild) {
                await addContributionFromDonate(channel.guild, userId, amount);
            }

            if (channel && channel.isTextBased()) {
                const totalDonated = fundData.donors[userId];
                const thankEmbed = new EmbedBuilder()
                    .setColor("#00C853")
                    .setTitle("💖 CẢM ƠN ĐÓNG GÓP CHO SERVER!")
                    .setDescription(
                        `Xin chân thành cảm ơn <@${userId}> đã donate **${amount.toLocaleString("vi-VN")} VNĐ** cho máy chủ!\n` +
                        `🏅 **Tổng đóng góp tích lũy:** \`${totalDonated.toLocaleString("vi-VN")} VNĐ\``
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

                await refreshFundStickyPanel(client, false);
            }

            return res.status(200).json({ success: true, amount, userId });
        } catch (err) {
            console.error("❌ Lỗi xử lý webhook SePay:", err);
            return res.status(500).json({ success: false, message: "Internal Server Error" });
        }
    });

    const PORT = Number(process.env.PORT) || 3000;
    app.listen(PORT, "0.0.0.0", () => {
        console.log(`🌐 Cổng Webhook SePay 24/7 đang lắng nghe tại 0.0.0.0:${PORT} (Data: ${DATA_DIR})`);
    });
}

async function handleFundButtonInteraction(interaction) {
    if (!interaction.isButton()) return false;

    // Bấm nút lấy QR ban đầu hoặc bấm chọn nhanh mệnh giá
    if (interaction.customId === "btn_get_donate_qr" || interaction.customId.startsWith("btn_qr_amt_")) {
        const isUpdate = interaction.customId.startsWith("btn_qr_amt_");
        const amount = isUpdate ? Number(interaction.customId.replace("btn_qr_amt_", "")) || 0 : 0;

        if (isUpdate) {
            await interaction.deferUpdate();
        } else {
            await interaction.deferReply({ flags: 64 });
        }

        const { embed, amountRow } = buildUserQrPayload(interaction.user.id, amount);

        try {
            const qrAttachment = await getQrAttachment(interaction.user.id, amount);
            embed.setImage("attachment://qr-donate.png");
            await interaction.editReply({
                embeds: [embed],
                components: [amountRow],
                files: [qrAttachment]
            });
        } catch (err) {
            console.error("❌ Lỗi tải ảnh QR SePay:", err);
            embed.setImage(buildVietQrUrl(interaction.user.id, amount));
            await interaction.editReply({
                embeds: [embed],
                components: [amountRow],
                files: []
            });
        }
        return true;
    }

    if (interaction.customId === "btn_top_donors") {
        const data = readFundData();
        const sorted = Object.entries(data.donors)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 10);

        const medals = ["🥇", "🥈", "🥉"];
        const listText = sorted.length > 0
            ? sorted.map(([uid, total], idx) => {
                const prefix = medals[idx] || `**#${idx + 1}**`;
                return `${prefix} — <@${uid}>: \`${total.toLocaleString("vi-VN")} VNĐ\``;
            }).join("\n")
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