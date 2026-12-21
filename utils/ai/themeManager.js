const fs = require("fs");
const { ChannelType } = require("discord.js");
const { THEME_BACKUP_FILE_PATH } = require("./config");
const { askGeminiWithTools } = require("./geminiClient");

let isThemeJobRunning = false;

const FONT_MAPS = {
    small_caps: {
        a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ", j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ",
        n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ", s: "ꜱ", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ"
    },
    bold_sans: {
        a: "𝗮", b: "𝗯", c: "𝗰", d: "𝗱", e: "𝗲", f: "𝗳", g: "𝗴", h: "𝗵", i: "𝗶", j: "𝗷", k: "𝗸", l: "𝗹", m: "𝗺",
        n: "𝗻", o: "𝗼", p: "𝗽", q: "𝗾", r: "𝗿", s: "𝘀", t: "𝘁", u: "𝘂", v: "𝘃", w: "𝘄", x: "𝘅", y: "𝘆", z: "𝘇",
        A: "𝗔", B: "𝗕", C: "𝗖", D: "𝗗", E: "𝗘", F: "𝗙", G: "𝗚", H: "𝗛", I: "𝗜", J: "𝗝", K: "𝗞", L: "𝗟", M: "𝗠",
        N: "𝗡", O: "𝗢", P: "𝗣", Q: "𝗤", R: "𝗥", S: "𝗦", T: "𝗧", U: "𝗨", V: "𝗩", W: "𝗪", X: "𝗫", Y: "𝗬", Z: "𝗭",
        "0": "𝟬", "1": "𝟭", "2": "𝟮", "3": "𝟯", "4": "𝟰", "5": "𝟱", "6": "𝟲", "7": "𝟳", "8": "𝟴", "9": "𝟵"
    },
    monospace: {
        a: "𝚊", b: "𝚋", c: "𝚌", d: "𝚍", e: "𝚎", f: "𝚏", g: "𝚐", h: "𝚑", i: "𝚒", j: "𝚓", k: "𝚔", l: "𝚕", m: "𝚖",
        n: "𝚗", o: "𝚘", p: "𝚙", q: "𝚚", r: "𝚛", s: "𝚜", t: "𝚝", u: "𝚞", v: "𝚟", w: "𝚠", x: "𝚡", y: "𝚢", z: "𝚣"
    }
};

function applyCustomFont(text, fontStyle) {
    if (!fontStyle || fontStyle === "default" || !FONT_MAPS[fontStyle]) return text;
    const map = FONT_MAPS[fontStyle];
    const source = fontStyle === "small_caps" ? text.toLowerCase() : text;
    return Array.from(source).map(ch => map[ch] || ch).join("");
}

function loadThemeBackup() {
    try {
        if (fs.existsSync(THEME_BACKUP_FILE_PATH)) {
            return JSON.parse(fs.readFileSync(THEME_BACKUP_FILE_PATH, "utf8"));
        }
    } catch (_) {}
    return null;
}

function saveThemeBackup(data) {
    try {
        fs.writeFileSync(THEME_BACKUP_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
        console.error("⚠️ Lỗi lưu backup chủ đề kênh:", err);
    }
}

function getDecoratableChannels(guild) {
    return Array.from(guild.channels.cache.values()).filter(ch => {
        if (ch.type === ChannelType.GuildCategory) return false;
        const isTextOrForum = ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement || ch.type === ChannelType.GuildForum;
        const isVoice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
        if (!isTextOrForum && !isVoice) return false;
        if (ch.name.includes("Tạo phòng") || ch.name.startsWith("➕")) return false;
        return true;
    });
}

function ensureDefaultBackup(channels) {
    const existing = loadThemeBackup();
    if (existing && existing.channels && Object.keys(existing.channels).length > 0) {
        return existing;
    }

    const snapshot = {
        savedAt: Date.now(),
        currentTheme: "default",
        channels: {}
    };
    for (const ch of channels) {
        snapshot.channels[ch.id] = ch.name;
    }
    saveThemeBackup(snapshot);
    return snapshot;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function runChannelRenameQueue(guild, renamePlan, reportChannel, finishText) {
    isThemeJobRunning = true;
    let updatedCount = 0;

    try {
        for (const item of renamePlan) {
            const ch = guild.channels.cache.get(item.id);
            if (!ch) continue;
            const nextName = item.newName.slice(0, 100);
            if (ch.name === nextName) continue;

            try {
                await ch.setName(nextName, "Đổi chủ đề server bởi AI Thầy");
                updatedCount++;
                await sleep(1200);
            } catch (err) {
                console.warn(`⚠️ Không đổi được tên kênh ${ch.name}:`, err.message);
            }
        }
    } finally {
        isThemeJobRunning = false;
    }

    if (reportChannel) {
        await reportChannel.send(`${finishText} (**${updatedCount}** kênh đã cập nhật).`).catch(() => {});
    }
}

// Tự động thay icon trong khung 「...」 hoặc bọc 2 đầu voice mà vẫn giữ nguyên cấu trúc kênh gốc
function buildDecoratedName(originalName, isVoice, iconPack, fontStyle) {
    const {
        chat = "🎄",
        game = "🎁",
        bot = "🎅",
        voice = "🎄",
        general = ["⛄", "🦌", "🔔", "🕯️", "❄️", "🎊"]
    } = iconPack;

    let result = originalName;

    if (isVoice) {
        // Bóc bỏ emoji cũ ở 2 đầu tên voice (ví dụ "🎄 Phòng 1 🎄" -> "Phòng 1")
        const coreVoice = originalName
            .replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/gu, "")
            .replace(/[\p{Extended_Pictographic}\uFE0F\s]+$/gu, "")
            .trim() || originalName;
        result = `${voice} ${coreVoice} ${voice}`;
    } else if (/「[^」]+」/.test(originalName)) {
        // Kênh có khung ┃「💬」CHAT・CHUNG hoặc ╰「😎」highlights
        const lower = originalName.toLowerCase();
        let chosenIcon = general[Math.floor(Math.random() * general.length)];
        if (/chat|chung|link|tarot|nối/.test(lower)) chosenIcon = chat;
        else if (/game|valorant|tft|line|id/.test(lower)) chosenIcon = game;
        else if (/bot|spam|mic/.test(lower)) chosenIcon = bot;

        result = originalName.replace(/「[^」]+」/, `「${chosenIcon}」`);
    }

    if (fontStyle && fontStyle !== "default") {
        result = result.replace(/[A-Za-z0-9]+/g, word => applyCustomFont(word, fontStyle));
    }

    return result;
}

async function applyServerTheme({ guild, themeName, fontStyle = "default", customNotes = "", reportChannel }) {
    if (isThemeJobRunning) {
        return "⏳ Từ từ sếp ơi, em đang chạy dở đợt đổi chủ đề trước, đợi tầm 20 giây xong rồi đổi tiếp nha.";
    }

    const channels = getDecoratableChannels(guild);
    if (channels.length === 0) return "❌ Không tìm thấy kênh nào để đổi.";

    const backup = ensureDefaultBackup(channels);
    const isResetDefault = /^(default|mặc\s*định|gốc|ban\s*đầu|cũ|bình\s*thường)$/i.test(themeName.trim());

    if (isResetDefault) {
        const plan = [];
        for (const ch of channels) {
            const originalName = backup.channels[ch.id];
            if (originalName && ch.name !== originalName) {
                plan.push({ id: ch.id, newName: originalName });
            }
        }

        if (plan.length === 0) {
            return "✅ Server đang ở sẵn chủ đề mặc định rồi sếp!";
        }

        backup.currentTheme = "default";
        saveThemeBackup(backup);

        runChannelRenameQueue(guild, plan, reportChannel, "✅ Đã khôi phục xong toàn bộ tên kênh về **chủ đề mặc định** ban đầu");
        return `🔄 Đang trả lại nguyên bản **${plan.length}** kênh về **chủ đề mặc định** (mất khoảng ${Math.ceil(plan.length * 1.2)} giây)...`;
    }

    // Chỉ yêu cầu Gemini trả về bộ 8 emoji chủ đề siêu nhẹ (~80 tokens) -> nhanh < 1s, không bao giờ lỗi 503
    const aiRes = await askGeminiWithTools({
        systemPrompt: `Bạn là stylist trang trí Discord. Hãy chọn bộ emoji phù hợp nhất cho chủ đề "${themeName}" ${customNotes ? `(${customNotes})` : ""}. Trả về DUY NHẤT 1 dòng JSON đúng định dạng: {"chat":"emoji1","game":"emoji2","bot":"emoji3","voice":"emoji4","general":["emoji5","emoji6","emoji7","emoji8"]}`,
        userPrompt: `Tạo bộ emoji chủ đề: ${themeName}`,
        maxTokens: 150,
        temperature: 0.7
    });

    let iconPack = { chat: "🎄", game: "🎁", bot: "🎅", voice: "🎄", general: ["⛄", "🦌", "🔔", "🕯️"] };
    if (aiRes?.text) {
        try {
            const start = aiRes.text.indexOf("{");
            const end = aiRes.text.lastIndexOf("}");
            if (start !== -1 && end !== -1) {
                const parsed = JSON.parse(aiRes.text.slice(start, end + 1));
                if (parsed.chat && parsed.voice) iconPack = parsed;
            }
        } catch (_) {}
    }

    const parsedPlan = channels.map(ch => {
        const isVoice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
        const baseName = backup.channels[ch.id] || ch.name;
        return {
            id: ch.id,
            newName: buildDecoratedName(baseName, isVoice, iconPack, fontStyle)
        };
    });

    backup.currentTheme = themeName;
    saveThemeBackup(backup);

    runChannelRenameQueue(guild, parsedPlan, reportChannel, `🎨 Đã trang trí xong chủ đề **${themeName}**`);
    return `✨ Ok sếp! Đang thay áo mới **chủ đề ${themeName}** cho **${parsedPlan.length}** kênh (giữ nguyên tên danh mục, xong sau ~${Math.ceil(parsedPlan.length * 1.2)} giây)...`;
}

module.exports = { applyServerTheme };