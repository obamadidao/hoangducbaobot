const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const {
    getUserLevelProfile,
    getRequiredExpForNextLevel,
    renderProgressBar
} = require("../utils/levelManager");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("level")
        .setDescription("Xem cấp độ Danh vọng & Cống hiến cùng thanh tiến trình của bản thân hoặc người khác")
        .addUserOption(opt =>
            opt.setName("thanhvien")
                .setDescription("Thành viên muốn kiểm tra (bỏ trống để xem của chính bạn)")
                .setRequired(false)
        ),

    async execute(interaction) {
        const targetUser = interaction.options.getUser("thanhvien") || interaction.user;
        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
        const displayName = targetMember?.displayName || targetUser.globalName || targetUser.username;

        const profile = getUserLevelProfile(targetUser.id);

        const contribReq = getRequiredExpForNextLevel(profile.contribLevel);
        const contribBar = renderProgressBar(profile.contribExp, contribReq);

        const fameReq = getRequiredExpForNextLevel(profile.fameLevel);
        const fameBar = renderProgressBar(profile.fameExp, fameReq);

        const embed = new EmbedBuilder()
            .setColor("#00AE8D")
            .setAuthor({
                name: "HỒ SƠ CẤP ĐỘ THÀNH VIÊN",
                iconURL: targetUser.displayAvatarURL({ dynamic: true })
            })
            .setTitle(`👤 ${displayName} (@${targetUser.username})`)
            .setThumbnail(targetUser.displayAvatarURL({ extension: "png", size: 512 }))
            .addFields(
                {
                    name: `💎 Cấp độ Cống hiến: Level ${profile.contribLevel}`,
                    value:
                        `• **Tiến trình:** \`${profile.contribExp} / ${contribReq} EXP\` (Lên Lv.${profile.contribLevel + 1})\n` +
                        `${contribBar}`,
                    inline: false
                },
                {
                    name: `🌟 Cấp độ Danh vọng: Level ${profile.fameLevel}`,
                    value:
                        `• **Tiến trình:** \`${profile.fameExp} / ${fameReq} EXP\` (Lên Lv.${profile.fameLevel + 1})\n` +
                        `${fameBar}`,
                    inline: false
                }
            )
            .setFooter({ text: "Tiếp tục tương tác và đóng góp để mở khóa các phần thưởng & thành tựu sắp tới!" })
            .setTimestamp();

        return interaction.reply({ embeds: [embed] });
    }
};