const TARGET_TAG_TEXT = "𝓝g6";
const CACHE_TTL_MS = 3 * 60 * 1000; // Cache 3 phút/user để tránh gọi REST API liên tục

// Map<userId, { hasTag: boolean, checkedAt: number }>
const tagStatusCache = new Map();

/**
 * Kiểm tra user có đang đeo Server Tag chính chủ của server này ("𝓝g6") hay không.
 * Hỗ trợ cả discord.js bản mới (user.primaryGuild) lẫn fallback gọi thẳng Discord API v10.
 */
async function hasActiveServerTag(user, guildId) {
    if (!user || user.bot || !guildId) return false;

    const now = Date.now();
    const cached = tagStatusCache.get(user.id);
    if (cached && now - cached.checkedAt < CACHE_TTL_MS) {
        return cached.hasTag;
    }

    let primaryGuild = user.primaryGuild || user.primary_guild || null;

    // Nếu discord.js bản hiện tại chưa parse sẵn primaryGuild -> lấy trực tiếp từ Discord REST API
    if (!primaryGuild && process.env.TOKEN) {
        try {
            const res = await fetch(`https://discord.com/api/v10/users/${user.id}`, {
                headers: { Authorization: `Bot ${process.env.TOKEN}` }
            });
            if (res.ok) {
                const rawUser = await res.json();
                primaryGuild = rawUser.primary_guild || null;
            }
        } catch (_) {}
    }

    const isSameGuild = String(primaryGuild?.identity_guild_id || primaryGuild?.identityGuildId || "") === String(guildId);
    const isEnabled = Boolean(primaryGuild?.identity_enabled ?? primaryGuild?.identityEnabled);
    const tagText = String(primaryGuild?.tag || "");

    // Bắt buộc phải thuộc đúng server mình + đang bật hiển thị + khớp tag "𝓝g6"
    const hasTag = isSameGuild && isEnabled && (!TARGET_TAG_TEXT || tagText === TARGET_TAG_TEXT);

    tagStatusCache.set(user.id, { hasTag, checkedAt: now });
    return hasTag;
}

/**
 * Tính toán mức EXP Danh vọng & Đóng góp nhận được khi chat/hoạt động
 * @param {boolean} hasTag - Kết quả từ hasActiveServerTag()
 * @param {number} baseFameExp - Điểm Danh vọng gốc mỗi lần nhắn (mặc định nếu chưa truyền)
 * @param {number} baseContribExp - Điểm Đóng góp gốc mỗi lần nhắn (mặc định 0)
 */
function calculateTaggedExpReward(hasTag, baseFameExp = 10, baseContribExp = 0) {
    if (!hasTag) {
        return {
            fameExp: baseFameExp,
            contribExp: baseContribExp,
            isBoosted: false
        };
    }

    return {
        // Tăng +60% điểm Danh vọng (hoặc tối thiểu +6 điểm) so với người không đeo tag
        fameExp: Math.max(Math.round(baseFameExp * 1.6), baseFameExp + 6),
        // Cộng thêm 1 tẹo điểm Đóng góp (+2 EXP đóng góp mỗi lượt nhận EXP)
        contribExp: baseContribExp + 2,
        isBoosted: true
    };
}

module.exports = {
    hasActiveServerTag,
    calculateTaggedExpReward
};