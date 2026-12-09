const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const VOICE_LOG_CHANNEL_ID = "1580223344748265512"; // Kênh log Voice cho Admin

// Lưu tạm mốc thời gian vào phòng: key = `${guildId}_${userId}`
const activeVoiceSessions = new Map();

function formatVietnamDateTime(timestamp = Date.now()) {
    const date = new Date(timestamp);
    const timeStr = date.toLocaleTimeString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
    const dateStr = date.toLocaleDateString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    });
    return `${timeStr} • ${dateStr}`;
}

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts = [];
    if (hours > 0) parts.push(`${hours} giờ`);
    if (minutes > 0) parts.push(`${minutes} phút`);
    if (seconds > 0 || parts.length === 0) parts.push(`${seconds} giây`);
    return parts.join(" ");
}

async function getLogChannel(guild) {
    const channel = await guild.channels.fetch(VOICE_LOG_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased()) return null;
    if (!channel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages)) return null;
    return channel;
}

module.exports = {
    name: "voiceStateUpdate",
    async execute(oldState, newState) {
        const guild = newState.guild || oldState.guild;
        const member = newState.member || oldState.member;
        if (!guild || !member || member.user.bot) return;

        const oldChannel = oldState.channel;
        const newChannel = newState.channel;

        // Bỏ qua bật/tắt mic, loa, cam, share screen trong cùng 1 phòng
        if (oldChannel?.id === newChannel?.id) return;

        const logChannel = await getLogChannel(guild);
        if (!logChannel) return;

        const now = Date.now();
        const sessionKey = `${guild.id}_${member.id}`;
        const displayName = member.displayName || member.user.globalName || member.user.username;
        const avatarUrl = member.user.displayAvatarURL({ dynamic: true });

        // 1. THAM GIA VOICE
        if (!oldChannel && newChannel) {
            activeVoiceSessions.set(sessionKey, {
                channelId: newChannel.id,
                joinedAt: now
            });

            const joinEmbed = new EmbedBuilder()
                .setColor("#2ECC71")
                .setAuthor({ name: `${displayName} (${member.user.tag})`, iconURL: avatarUrl })
                .setDescription(
                    `🟢 **ĐÃ THAM GIA KÊNH VOICE**\n` +
                    `• **Thành viên:** <@${member.id}>\n` +
                    `• **Kênh thoại:** <#${newChannel.id}> (\`${newChannel.name}\`)\n` +
                    `• **Thời gian vào:** \`${formatVietnamDateTime(now)}\``
                )
                .setFooter({ text: `User ID: ${member.id}` })
                .setTimestamp(now);

            await logChannel.send({ embeds: [joinEmbed] }).catch(() => {});
            return;
        }

        // 2. THOÁT KHỎI VOICE
        if (oldChannel && !newChannel) {
            const session = activeVoiceSessions.get(sessionKey);
            activeVoiceSessions.delete(sessionKey);

            const joinedAtText = session?.joinedAt
                ? `\`${formatVietnamDateTime(session.joinedAt)}\``
                : "`Không xác định (trước khi bot khởi động)`";
            const durationText = session?.joinedAt
                ? `\`${formatDuration(now - session.joinedAt)}\``
                : "`Không xác định`";

            const leaveEmbed = new EmbedBuilder()
                .setColor("#E74C3C")
                .setAuthor({ name: `${displayName} (${member.user.tag})`, iconURL: avatarUrl })
                .setDescription(
                    `🔴 **ĐÃ RỜI KÊNH VOICE**\n` +
                    `• **Thành viên:** <@${member.id}>\n` +
                    `• **Kênh thoại:** <#${oldChannel.id}> (\`${oldChannel.name}\`)\n` +
                    `• **Thời gian vào:** ${joinedAtText}\n` +
                    `• **Thời gian thoát:** \`${formatVietnamDateTime(now)}\`\n` +
                    `• **Tổng thời gian ở phòng:** ${durationText}`
                )
                .setFooter({ text: `User ID: ${member.id}` })
                .setTimestamp(now);

            await logChannel.send({ embeds: [leaveEmbed] }).catch(() => {});
            return;
        }

        // 3. CHUYỂN TỪ KÊNH VOICE A SANG B
        if (oldChannel && newChannel && oldChannel.id !== newChannel.id) {
            const oldSession = activeVoiceSessions.get(sessionKey);
            const oldDurationText = oldSession?.joinedAt
                ? `\`${formatDuration(now - oldSession.joinedAt)}\``
                : "`Không xác định`";

            activeVoiceSessions.set(sessionKey, {
                channelId: newChannel.id,
                joinedAt: now
            });

            const moveEmbed = new EmbedBuilder()
                .setColor("#F39C12")
                .setAuthor({ name: `${displayName} (${member.user.tag})`, iconURL: avatarUrl })
                .setDescription(
                    `🔄 **ĐÃ CHUYỂN KÊNH VOICE**\n` +
                    `• **Thành viên:** <@${member.id}>\n` +
                    `• **Từ kênh:** <#${oldChannel.id}> (\`${oldChannel.name}\`) — *ở ${oldDurationText}*\n` +
                    `• **Sang kênh:** <#${newChannel.id}> (\`${newChannel.name}\`)\n` +
                    `• **Thời điểm chuyển:** \`${formatVietnamDateTime(now)}\``
                )
                .setFooter({ text: `User ID: ${member.id}` })
                .setTimestamp(now);

            await logChannel.send({ embeds: [moveEmbed] }).catch(() => {});
        }
    }
};