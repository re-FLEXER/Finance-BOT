const { GoogleGenerativeAI } = require('@google/generative-ai');
const Groq = require('groq-sdk');
const { ALL_ALLOWED_CATEGORIES } = require('./categories');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const GEMINI_INTERACTIVE_TIMEOUT_MS = 12000;
const GEMINI_REPORT_TIMEOUT_MS = 30000;

// ==========================================
// ⏳ СПІЛЬНІ ДОПОМІЖНІ ФУНКЦІЇ ДЛЯ AI-ЗАПИТІВ
// ==========================================
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ==========================================
// 🤖 ГЕНЕРАЦІЯ ТЕКСТУ З РЕЗЕРВНИМ ПРОВАЙДЕРОМ
// ==========================================
/**
 * 🤖 Запитує структуровану відповідь у Gemini та за помилки перемикається на Groq.
 * @param {string} prompt — текст запиту для обох ШІ-провайдерів.
 * @param {{json?: boolean, timeoutMs?: number, responseSchema?: object}} [options] — параметри формату та таймауту.
 * @returns {Promise<{text: string, provider: string}>} Очищена відповідь і назва провайдера.
 */
async function generateTextWithFallback(prompt, {
    json = true,
    timeoutMs = GEMINI_INTERACTIVE_TIMEOUT_MS,
    responseSchema
} = {}) {
    let rawText;
    let providerName;

    try {
        const generationConfig = json
            ? {
                responseMimeType: 'application/json',
                ...(responseSchema ? { responseSchema } : {})
            }
            : undefined;

        const modelConfig = {
            model: 'gemini-3.6-flash',
            ...(generationConfig ? { generationConfig } : {})
        };
        const model = genAI.getGenerativeModel(modelConfig, { timeout: timeoutMs });
        const result = await model.generateContent(prompt);
        rawText = result.response.text();
        providerName = 'Gemini (3.6 Flash)';
    } catch (geminiErr) {
        console.error('🚨 [AI FALLBACK] Помилка виклику Gemini (gemini-3.6-flash):', {
            message: geminiErr.message,
            status: geminiErr.status || geminiErr.statusCode || 'N/A',
            stack: geminiErr.stack
        });
        try {
            const allowedList = ALL_ALLOWED_CATEGORIES.join(', ');
            const chatCompletion = await groq.chat.completions.create({
                messages: [
                    ...(json ? [{
                        role: 'system',
                        content: `You are a strict JSON extractor for a Ukrainian financial bot. ALL category names MUST be in Ukrainian and chosen STRICTLY from this list: [${allowedList}]. NEVER use Alcohol/Tobacco/Vaping or English words. Output ONLY valid JSON.`
                    }] : []),
                    { role: 'user', content: prompt }
                ],
                model: 'openai/gpt-oss-120b',
            });

            rawText = chatCompletion.choices[0]?.message?.content || '';
            providerName = 'Groq (GPT-OSS-120B)';
        } catch (groqErr) {
            throw new Error('ALL_AI_PROVIDERS_DOWN', { cause: groqErr });
        }
    }

    let cleanedText = rawText.trim();

    if (json) {
        cleanedText = cleanedText
            .replace(/```json/gi, '')
            .replace(/```/g, '');

        const firstBrace = cleanedText.indexOf('{');
        const lastBrace = cleanedText.lastIndexOf('}');

        if (firstBrace !== -1 && lastBrace !== -1) {
            cleanedText = cleanedText.substring(firstBrace, lastBrace + 1);
        }
    }

    return {
        text: cleanedText,
        provider: providerName
    };
}

// ==========================================
// 💬 ДІАЛОГОВИЙ ЗАПИТ З ІСТОРІЄЮ ПОВІДОМЛЕНЬ
// ==========================================
async function generateChatTextWithFallback(systemInstruction, history, userText) {
    let rawText;
    let providerName;

    try {
        const model = genAI.getGenerativeModel({
            model: 'gemini-3.6-flash',
            systemInstruction
        }, { timeout: GEMINI_INTERACTIVE_TIMEOUT_MS });
        const chat = model.startChat({ history });
        const result = await chat.sendMessage(userText);
        rawText = result.response.text();
        providerName = 'Gemini (3.6 Flash)';
    } catch (geminiErr) {
        console.error('🚨 [AI FALLBACK] Помилка виклику Gemini (gemini-3.6-flash):', {
            message: geminiErr.message,
            status: geminiErr.status || geminiErr.statusCode || 'N/A',
            stack: geminiErr.stack
        });
        try {
            const messages = [
                { role: 'system', content: systemInstruction },
                ...history.map((message) => ({
                    role: message.role === 'model' ? 'assistant' : message.role,
                    content: message.parts.map((part) => part.text || '').join('')
                })),
                { role: 'user', content: userText }
            ];
            const chatCompletion = await groq.chat.completions.create({
                messages,
                model: 'openai/gpt-oss-120b'
            });

            rawText = chatCompletion.choices[0]?.message?.content || '';
            providerName = 'Groq (GPT-OSS-120B)';
        } catch (groqErr) {
            throw new Error('ALL_AI_PROVIDERS_DOWN', { cause: groqErr });
        }
    }

    return {
        text: rawText,
        provider: providerName
    };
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