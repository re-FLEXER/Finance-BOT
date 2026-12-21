const { GoogleGenerativeAI } = require('@google/generative-ai');
const Groq = require('groq-sdk');
const { ALL_ALLOWED_CATEGORIES } = require('./categories');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const GEMINI_INTERACTIVE_TIMEOUT_MS = 12000;
const GEMINI_REPORT_TIMEOUT_MS = 30000;

const GROQ_MAIN_MODEL = 'openai/gpt-oss-120b';
const GROQ_BACKUP_MODEL = 'qwen/qwen3.8-27b';
const GEMINI_EMERGENCY_MODEL = 'gemini-3.5-flash-lite';

// ==========================================
// ⏳ СПІЛЬНІ ДОПОМІЖНІ ФУНКЦІЇ ДЛЯ AI-ЗАПИТІВ
// ==========================================
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stripThinkingTags(text) {
    return String(text || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
}

function normalizeProviderResponse(rawText, json) {
    let cleanedText = stripThinkingTags(rawText);

    if (json) {
        cleanedText = cleanedText
            .replace(/```json/gi, '')
            .replace(/```/g, '')
            .trim();

        const firstBrace = cleanedText.indexOf('{');
        const lastBrace = cleanedText.lastIndexOf('}');

        if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
            throw new Error('Очікувався JSON-об’єкт, але відповідь не містить валідних дужок {}');
        }

        cleanedText = cleanedText.substring(firstBrace, lastBrace + 1);
    }

    if (!cleanedText) {
        throw new Error('Порожня відповідь від AI-провайдера');
    }

    return cleanedText;
}

async function callGroqCompletion(model, messages, timeoutMs) {
    const chatCompletion = await groq.chat.completions.create(
        { model, messages },
        { timeout: timeoutMs, maxRetries: 0 }
    );
    return chatCompletion.choices[0]?.message?.content || '';
}

async function runProviderCascade(steps) {
    let lastError = null;

    for (const step of steps) {
        try {
            return await step.run();
        } catch (err) {
            lastError = err;
            const status = err?.status || err?.statusCode || 'N/A';
            console.warn(`⚠️ [AI FALLBACK] ${step.label} недоступний (status=${status}): ${err?.message || err}`);
        }
    }

    throw new Error('ALL_AI_PROVIDERS_DOWN', { cause: lastError });
}

// ==========================================
// 🤖 ГЕНЕРАЦІЯ ТЕКСТУ З КАСКАДОМ ПРОВАЙДЕРІВ
// ==========================================
/**
 * 🤖 Каскад: Groq (GPT-OSS-120B) → Groq (Qwen 3.8 27B) → Gemini (3.5 Flash-Lite).
 * @param {string} prompt — текст запиту для ШІ-провайдерів.
 * @param {{json?: boolean, timeoutMs?: number, responseSchema?: object}} [options] — параметри формату та таймауту.
 * @returns {Promise<{text: string, provider: string}>} Очищена відповідь і назва провайдера.
 */
async function generateTextWithFallback(prompt, {
    json = true,
    timeoutMs = GEMINI_INTERACTIVE_TIMEOUT_MS,
    responseSchema
} = {}) {
    const allowedList = ALL_ALLOWED_CATEGORIES.join(', ');
    const groqMessages = [
        ...(json ? [{
            role: 'system',
            content: `You are a strict JSON extractor for a Ukrainian financial bot. ALL category names MUST be in Ukrainian and chosen STRICTLY from this list: [${allowedList}]. NEVER use Alcohol/Tobacco/Vaping or English words. Output ONLY valid JSON.`
        }] : []),
        { role: 'user', content: prompt }
    ];

    return runProviderCascade([
        {
            label: `Groq (${GROQ_MAIN_MODEL})`,
            run: async () => {
                const raw = await callGroqCompletion(GROQ_MAIN_MODEL, groqMessages, timeoutMs);
                return {
                    text: normalizeProviderResponse(raw, json),
                    provider: 'Groq (GPT-OSS-120B)'
                };
            }
        },
        {
            label: `Groq (${GROQ_BACKUP_MODEL})`,
            run: async () => {
                const raw = await callGroqCompletion(GROQ_BACKUP_MODEL, groqMessages, timeoutMs);
                return {
                    text: normalizeProviderResponse(raw, json),
                    provider: 'Groq (Qwen 3.8 27B)'
                };
            }
        },
        {
            label: `Gemini (${GEMINI_EMERGENCY_MODEL})`,
            run: async () => {
                const generationConfig = json
                    ? {
                        responseMimeType: 'application/json',
                        ...(responseSchema ? { responseSchema } : {})
                    }
                    : undefined;

                const modelConfig = {
                    model: GEMINI_EMERGENCY_MODEL,
                    ...(generationConfig ? { generationConfig } : {})
                };
                const model = genAI.getGenerativeModel(modelConfig, { timeout: timeoutMs });
                const result = await model.generateContent(prompt);
                return {
                    text: normalizeProviderResponse(result.response.text(), json),
                    provider: 'Gemini (3.5 Flash-Lite)'
                };
            }
        }
    ]);
}

// ==========================================
// 💬 ДІАЛОГОВИЙ ЗАПИТ З ІСТОРІЄЮ ПОВІДОМЛЕНЬ
// ==========================================
async function generateChatTextWithFallback(systemInstruction, history, userText) {
    const groqMessages = [
        { role: 'system', content: systemInstruction },
        ...history.map((message) => ({
            role: message.role === 'model' ? 'assistant' : message.role,
            content: message.parts.map((part) => part.text || '').join('')
        })),
        { role: 'user', content: userText }
    ];

    return runProviderCascade([
        {
            label: `Groq (${GROQ_MAIN_MODEL})`,
            run: async () => {
                const raw = await callGroqCompletion(GROQ_MAIN_MODEL, groqMessages, GEMINI_INTERACTIVE_TIMEOUT_MS);
                return {
                    text: normalizeProviderResponse(raw, false),
                    provider: 'Groq (GPT-OSS-120B)'
                };
            }
        },
        {
            label: `Groq (${GROQ_BACKUP_MODEL})`,
            run: async () => {
                const raw = await callGroqCompletion(GROQ_BACKUP_MODEL, groqMessages, GEMINI_INTERACTIVE_TIMEOUT_MS);
                return {
                    text: normalizeProviderResponse(raw, false),
                    provider: 'Groq (Qwen 3.8 27B)'
                };
            }
        },
        {
            label: `Gemini (${GEMINI_EMERGENCY_MODEL})`,
            run: async () => {
                const model = genAI.getGenerativeModel({
                    model: GEMINI_EMERGENCY_MODEL,
                    systemInstruction
                }, { timeout: GEMINI_INTERACTIVE_TIMEOUT_MS });
                const chat = model.startChat({ history });
                const result = await chat.sendMessage(userText);
                return {
                    text: normalizeProviderResponse(result.response.text(), false),
                    provider: 'Gemini (3.5 Flash-Lite)'
                };
            }
        }
    ]);
}

// ==========================================
// 🔁 ПОВТОРНІ СПРОБИ ДЛЯ ТИМЧАСОВИХ ПОМИЛОК
// ==========================================
async function generateTextWithRetry(prompt, maxRetries = 5, delayMs = 12000, options = {}) {
    const retryOptions = { timeoutMs: GEMINI_REPORT_TIMEOUT_MS, ...options };
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const result = await generateTextWithFallback(prompt, retryOptions);
            return result;
        } catch (err) {
            if (attempt === maxRetries) {
                throw new Error(`Не вдалося отримати відповідь від AI після ${maxRetries} спроб.`, { cause: err });
            }
            await sleep(delayMs);
        }
    }
}

module.exports = {
    GEMINI_INTERACTIVE_TIMEOUT_MS,
    GEMINI_REPORT_TIMEOUT_MS,
    generateTextWithFallback,
    generateChatTextWithFallback,
    generateTextWithRetry
};