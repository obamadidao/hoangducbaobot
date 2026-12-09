const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require("discord.js");
const { adminEditUserLevel, getRequiredExpForNextLevel } = require("../utils/levelManager");

const SUPER_ADMIN_ID = "1206317832674086944";

module.exports = {
    data: new SlashCommandBuilder()
        .setName("chinhlevel")
        .setDescription("[Admin] Chỉnh sửa Level hoặc EXP Danh vọng / Cống hiến của thành viên")
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt =>
            opt.setName("thanhvien")
                .setDescription("Thành viên cần chỉnh sửa (chọn chính bạn hoặc member khác)")
                .setRequired(true)
        )
        .addStringOption(opt =>
            opt.setName("loai")
                .setDescription("Chọn cột muốn chỉnh sửa")
                .setRequired(true)
                .addChoices(
                    { name: "💎 Cấp độ Cống hiến", value: "contrib" },
                    { name: "🌟 Cấp độ Danh vọng", value: "fame" }
                )
        )
        .addStringOption(opt =>
            opt.setName("thaotac")
                .setDescription("Kiểu chỉnh sửa")
                .setRequired(true)
                .addChoices(
                    { name: "➕ Cộng / Trừ EXP (nhập số âm để trừ)", value: "add_exp" },
                    { name: "🎯 Đặt chính xác EXP hiện tại", value: "set_exp" },
                    { name: "⬆️ Cộng / Trừ Level (nhập số âm để giảm)", value: "add_level" },
                    { name: "👑 Đặt chính xác Level", value: "set_level" }
                )
        )
        .addIntegerOption(opt =>
            opt.setName("giatri")
                .setDescription("Số lượng Level hoặc EXP muốn áp dụng")
                .setRequired(true)
        )
        .addStringOption(opt =>
            opt.setName("lydo")
                .setDescription("Lý do thưởng / điều chỉnh (VD: Tổ chức Event, Giveaway...)")
                .setRequired(false)
        ),

    async execute(interaction) {
        if (interaction.user.id !== SUPER_ADMIN_ID) {
            return interaction.reply({
                content: "❌ Bạn không có quyền sử dụng lệnh chỉnh sửa Level & EXP này!",
                flags: 64
            });
        }

        const targetUser = interaction.options.getUser("thanhvien");
        const category = interaction.options.getString("loai");
        const action = interaction.options.getString("thaotac");
        const value = interaction.options.getInteger("giatri");
        const reason = interaction.options.getString("lydo") || "Điều chỉnh bởi Quản trị viên";

        const updated = await adminEditUserLevel(interaction.guild, targetUser.id, category, action, value);

        const categoryLabel = category === "contrib" ? "💎 Cấp độ Cống hiến" : "🌟 Cấp độ Danh vọng";
        const currentLvl = category === "contrib" ? updated.contribLevel : updated.fameLevel;
        const currentExp = category === "contrib" ? updated.contribExp : updated.fameExp;
        const reqExp = getRequiredExpForNextLevel(currentLvl);

        const embed = new EmbedBuilder()
            .setColor("#F1C40F")
            .setTitle("⚙️ CẬP NHẬT CẤP ĐỘ & EXP THÀNH VIÊN")
            .setDescription(
                `👤 **Đối tượng:** <@${targetUser.id}>\n` +
                `📌 **Hạng mục:** ${categoryLabel}\n` +
                `🔧 **Thao tác:** \`${action}\` với giá trị \`${value}\`\n` +
                `📝 **Lý do:** *${reason}*\n\n` +
                `📊 **Trạng thái mới:** **Level ${currentLvl}** (\`${currentExp} / ${reqExp} EXP\`)`
            )
            .setFooter({ text: `Thực hiện bởi ${interaction.user.tag}` })
            .setTimestamp();

        return interaction.reply({ embeds: [embed], flags: 64 });
    }
};