const fs = require("fs");
const path = require("path");

const TRAINING_CHANNEL_ID = "1206324618517020732";     // #spam-lệnh-setting
const MEMORY_CHANNEL_ID = "1581430224048885942";       // #luu-tai-nguyen-chat-bot
const PROFILE_STORAGE_ID = "1517795059121262612";      // Kho ảnh profile
const GENERAL_CHAT_CHANNEL_ID = "1206335749864296560"; // #chat-chung
const WELCOME_CHANNEL_ID = "1365188548147548220";      // #.welcome
const GOODBYE_CHANNEL_ID = "1365188548147548220";      // ⚠️ Thay bằng ID #.goodbye nếu khác
const BOSS_ID = "678183931274854410";                  // Đại ca

const HOANG_DE_ROLE_ID = "1206317832674086944";        // Hoàng Đế
const MY_NU_ROLE_ID = "1206357280937873489";           // @Mỹ nữ
const NAM_NHAN_ROLE_ID = "1206358143202885683";        // @Nam nhân

const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync("/data") ? "/data" : path.join(__dirname, "..", ".."));

module.exports = {
    TRAINING_CHANNEL_ID,
    MEMORY_CHANNEL_ID,
    PROFILE_STORAGE_ID,
    GENERAL_CHAT_CHANNEL_ID,
    WELCOME_CHANNEL_ID,
    GOODBYE_CHANNEL_ID,
    BOSS_ID,
    HOANG_DE_ROLE_ID,
    MY_NU_ROLE_ID,
    NAM_NHAN_ROLE_ID,
    DATA_DIR,
    FUND_FILE_PATH: path.join(DATA_DIR, "server_fund.json"),
    LEVELS_FILE_PATH: path.join(DATA_DIR, "user_levels.json"),
    SLANG_FILE_PATH: path.join(DATA_DIR, "server_slang.json"),
    MEMBER_LOG_FILE_PATH: path.join(DATA_DIR, "member_logs.json"),
    THEME_BACKUP_FILE_PATH: path.join(DATA_DIR, "channel_theme_backup.json")
};