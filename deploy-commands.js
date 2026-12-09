require("dotenv").config();
const { REST, Routes } = require("discord.js");
const fs = require("fs");
const path = require("path");

const commands = [];
const commandsPath = path.join(__dirname, "commands");

if (fs.existsSync(commandsPath)) {
    const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith(".js"));

    for (const file of commandFiles) {
        const command = require(path.join(commandsPath, file));
        if (command.data) {
            const commandData = typeof command.data.toJSON === "function" ? command.data.toJSON() : command.data;
            commands.push(commandData);
        }
    }
}

const botToken = process.env.TOKEN || process.env.DISCORD_TOKEN || process.env.BOT_TOKEN;
const rest = new REST({ version: "10" }).setToken(botToken);

(async () => {
    try {
        const clientId = process.env.CLIENT_ID;
        const guildId = process.env.GUILD_ID;

        if (!clientId) {
            console.error("❌ THIẾU CLIENT_ID!");
            return;
        }

        // 1. Xóa sạch lệnh Guild cũ bị trùng trên server (nếu có GUILD_ID)
        if (guildId) {
            await rest.put(
                Routes.applicationGuildCommands(clientId, guildId),
                { body: [] }
            );
            console.log("🧹 Đã dọn sạch lệnh Guild cũ để chống trùng lặp.");
        }

        // 2. Đồng bộ chuẩn 1 bộ lệnh Global duy nhất
        const result = await rest.put(
            Routes.applicationCommands(clientId),
            { body: commands }
        );

        console.log(`✅ ĐÃ ĐỒNG BỘ CHUẨN ${result.length} LỆNH DUY NHẤT LÊN DISCORD!`);
    } catch (err) {
        console.error("❌ Lỗi khi đồng bộ lệnh:", err);
    }
})();