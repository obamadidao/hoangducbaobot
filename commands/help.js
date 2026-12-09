const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");

const OWNER_ID = "678183931274854410";

// Phân nhóm & mô tả chi tiết cho toàn bộ các lệnh hiện có của bot
const COMMAND_GROUPS = [
    {
        category: "🌟 Cấp Độ & Tra Cứu",
        commands: [
            { name: "level", desc: "Xem cấp độ Danh Vọng, Cống Hiến và tiến trình EXP của bản thân hoặc người khác." },
            { name: "help", desc: "Hiển thị danh sách tất cả lệnh hiện có và hướng dẫn chức năng." }
        ]
    },
    {
        category: "🪪 Hồ Sơ Thành Viên (Profile)",
        commands: [
            { name: "taoprofile", desc: "Tạo thẻ hồ sơ (Profile) cá nhân của bạn trên server." },
            { name: "suaprofile", desc: "Chỉnh sửa thông tin trong hồ sơ cá nhân." },
            { name: "suaanh", desc: "Cập nhật hình ảnh hiển thị cho thẻ hồ sơ." },
            { name: "xoaprofile", desc: "Xóa hồ sơ cá nhân hiện tại." },
            { name: "taohoprofile", desc: "Tạo hộ thẻ hồ sơ cho thành viên khác (Quản trị)." }
        ]
    },
    {
        category: "🎂 Sinh Nhật",
        commands: [
            { name: "birthday", desc: "Cài đặt hoặc xem ngày sinh nhật cá nhân để bot chúc mừng." },
            { name: "birthdays", desc: "Xem danh sách sinh nhật của các thành viên trong server." }
        ]
    },
    {
        category: "🎪 Sự Kiện Server",
        commands: [
            { name: "sukien", desc: "Xem thông tin chi tiết một sự kiện đang diễn ra." },
            { name: "danhsachsukien", desc: "Xem toàn bộ danh sách các sự kiện của server." },
            { name: "taosukien", desc: "Tạo lịch sự kiện mới trên server." },
            { name: "suasukien", desc: "Chỉnh sửa nội dung hoặc thời gian sự kiện đã tạo." },
            { name: "xoasukien", desc: "Xóa sự kiện khỏi danh sách." }
        ]
    },
    {
        category: "💬 Tiện Ích & Giải Trí",
        commands: [
            { name: "andanh", desc: "Gửi tin nhắn hoặc tâm sự ẩn danh vào kênh quy định." },
            { name: "testbonk", desc: "Thử nghiệm hiệu ứng/ảnh GIF Bonk vui nhộn." }
        ]
    },
    {
        category: "👑 Quản Trị & Ghim Tin (Admin / Đại ca)",
        adminOnly: true,
        commands: [
            { name: "chinhlevel", desc: "Cộng, trừ hoặc đặt lại cấp độ/EXP Danh Vọng & Cống Hiến cho thành viên." },
            { name: "sticky", desc: "Ghim cố định một tin nhắn luôn nằm ở dưới đáy kênh chat." },
            { name: "unsticky", desc: "Gỡ bỏ tin nhắn đang ghim đáy (Sticky) khỏi kênh." }
        ]
    }
];

module.exports = {
    data: new SlashCommandBuilder()
        .setName("help")
        .setDescription("Tra cứu danh sách toàn bộ lệnh hiện có và chức năng của từng lệnh")
        .addStringOption(option =>
            option
                .setName("lenh")
                .setDescription("Nhập tên lệnh cụ thể muốn xem chi tiết (bỏ trống để xem tất cả)")
                .setRequired(false)
        ),

    async execute(interaction) {
        const isOwnerOrAdmin =
            interaction.user.id === OWNER_ID ||
            interaction.memberPermissions?.has("Administrator");

        const query = interaction.options.getString("lenh")?.toLowerCase().replace(/^\//, "").trim();
        const loadedCommands = interaction.client.commands;

        // Trường hợp người dùng tra cứu 1 lệnh cụ thể: /help lenh:level
        if (query) {
            let foundCmd = null;
            let foundCategory = "";

            for (const group of COMMAND_GROUPS) {
                const match = group.commands.find(c => c.name === query);
                if (match) {
                    foundCmd = match;
                    foundCategory = group.category;
                    break;
                }
            }

            const clientCmd = loadedCommands?.get(query);
            if (!foundCmd && !clientCmd) {
                return interaction.reply({
                    content: `❌ Không tìm thấy lệnh \`/${query}\`. Gõ \`/help\` để xem toàn bộ danh sách lệnh hiện có.`,
                    flags: 64
                });
            }

            const detailEmbed = new EmbedBuilder()
                .setColor("#00A8FF")
                .setTitle(`📖 CHI TIẾT LỆNH: /${query}`)
                .addFields(
                    { name: "📂 Phân nhóm", value: foundCategory || "Lệnh hệ thống", inline: true },
                    { name: "📝 Chức năng", value: foundCmd?.desc || clientCmd?.data?.description || "Không có mô tả." }
                )
                .setFooter({ text: "Gõ /help (để trống) để xem toàn bộ lệnh của bot" });

            return interaction.reply({ embeds: [detailEmbed], flags: 64 });
        }

        // Trường hợp hiển thị toàn bộ danh sách lệnh
        const embed = new EmbedBuilder()
            .setColor("#5865F2")
            .setTitle(`🤖 DANH SÁCH LỆNH CỦA ${interaction.client.user.username.toUpperCase()}`)
            .setThumbnail(interaction.client.user.displayAvatarURL({ dynamic: true }))
            .setDescription(
                "Dưới đây là toàn bộ các lệnh (Slash Commands) hiện có trên server.\n" +
                "💡 *Mẹo: Gõ `/` trên thanh chat để chọn nhanh lệnh, hoặc dùng `/help lenh:<tên>` để tra cứu riêng.*"
            );

        const knownNames = new Set();

        for (const group of COMMAND_GROUPS) {
            // Ẩn nhóm lệnh Quản trị nếu người gọi là member thường
            if (group.adminOnly && !isOwnerOrAdmin) continue;

            const activeItems = group.commands.filter(cmd => {
                knownNames.add(cmd.name);
                // Hiển thị nếu lệnh có tồn tại trong client.commands (hoặc là chính lệnh help)
                return !loadedCommands || loadedCommands.has(cmd.name) || cmd.name === "help";
            });

            if (activeItems.length > 0) {
                const fieldText = activeItems
                    .map(cmd => `• **\`/${cmd.name}\`** — ${cmd.desc}`)
                    .join("\n");
                embed.addFields({ name: group.category, value: fieldText });
            }
        }

        // Tự động bắt thêm bất kỳ file lệnh mới nào bạn tạo sau này mà chưa kịp ghi vào COMMAND_GROUPS
        if (loadedCommands) {
            const extraCmds = [];
            for (const [name, cmdObj] of loadedCommands) {
                if (!knownNames.has(name)) {
                    const desc = cmdObj?.data?.description || "Lệnh bổ sung của server.";
                    extraCmds.push(`• **\`/${name}\`** — ${desc}`);
                }
            }
            if (extraCmds.length > 0) {
                embed.addFields({ name: "✨ Lệnh Mới Bổ Sung", value: extraCmds.join("\n") });
            }
        }

        embed.setFooter({
            text: `Tổng cộng ${loadedCommands ? loadedCommands.size : 19} lệnh đang hoạt động • Yêu cầu bởi ${interaction.user.username}`
        });

        await interaction.reply({ embeds: [embed], flags: 64 });
    }
};