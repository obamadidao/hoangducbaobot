let cachedFastModel = null;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function askGeminiWithTools({ systemPrompt, userPrompt, tools = [], maxTokens = 200, temperature = 0.8, jsonMode = false }) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    // Chỉ giữ các alias model đang hoạt động ổn định, loại bỏ hoàn toàn các model 404 cũ
    const baseModels = [
        { name: "gemini-flash-lite-latest", useThinkingBudget: false },
        { name: "gemini-flash-latest", useThinkingBudget: true },
        { name: "gemini-pro-latest", useThinkingBudget: true }
    ];

    const orderedModels = cachedFastModel
        ? [
            baseModels.find(m => m.name === cachedFastModel) || baseModels[0],
            ...baseModels.filter(m => m.name !== cachedFastModel)
          ]
        : baseModels;

    const safetySettings = [
        { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
    ];

    // Thử tối đa 2 vòng nếu gặp lỗi 503 (Server Google quá tải nhất thời)
    for (let attempt = 1; attempt <= 2; attempt++) {
        for (const model of orderedModels) {
            const startTime = Date.now();
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.name}:generateContent?key=${apiKey}`;
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), jsonMode ? 15000 : 8500);

            const generationConfig = {
                temperature,
                maxOutputTokens: maxTokens
            };
            if (jsonMode) {
                generationConfig.responseMimeType = "application/json";
            }
            if (model.useThinkingBudget) {
                generationConfig.thinkingConfig = { thinkingBudget: 0 };
            }

            const payload = {
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: "user", parts: [{ text: userPrompt }] }],
                safetySettings,
                generationConfig
            };

            if (tools.length > 0 && !jsonMode) {
                payload.tools = [{ functionDeclarations: tools }];
            }

            try {
                const response = await fetch(url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    signal: controller.signal,
                    body: JSON.stringify(payload)
                });
                clearTimeout(timeout);

                if (response.ok) {
                    const data = await response.json();
                    const parts = data?.candidates?.[0]?.content?.parts || [];
                    const textPart = parts.find(p => p.text)?.text || "";
                    const functionCalls = parts.filter(p => p.functionCall).map(p => p.functionCall);

                    if (textPart || functionCalls.length > 0) {
                        cachedFastModel = model.name;
                        console.log(`⚡ AI phản hồi sau ${Date.now() - startTime}ms (${model.name}) | Tools: ${functionCalls.length}`);
                        return { text: textPart.trim(), functionCalls };
                    }
                } else {
                    const errText = await response.text().catch(() => "");
                    console.warn(`⚠️ [Vòng ${attempt}] ${model.name} lỗi ${response.status} (${Date.now() - startTime}ms): ${errText.slice(0, 90)}`);
                    if (response.status === 503 || response.status === 429) {
                        await sleep(900);
                    }
                }
            } catch (err) {
                clearTimeout(timeout);
                console.warn(`⚠️ [Vòng ${attempt}] ${model.name} timeout (${Date.now() - startTime}ms): ${err.message}`);
            }
        }
    }

    return null;
}

module.exports = { askGeminiWithTools };