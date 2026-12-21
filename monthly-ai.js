const { generateTextWithFallback, GEMINI_REPORT_TIMEOUT_MS } = require('./fallback-ai');

// ==========================================
// 🧾 ФОРМУВАННЯ ЧЕСНОГО МІСЯЧНОГО ВЕРДИКТУ (CFO)
// ==========================================
/**
 * 🧾 Готує стислий, об'єктивний вердикт (і за потреби — 1 критичний фокус) на основі реальних метрик.
 * @param {object} analyticsData — результат getMonthlyAnalyticsData().
 * @returns {Promise<{success: boolean, audit?: {verdict: string, focus: string|null}, provider?: string, error?: string}>}
 */
async function generateMonthlyAudit(analyticsData) {
    const { metrics, topCategories, isFirstMonth, rating, facts, focusIssue, period } = analyticsData;

    const categoriesSummary = topCategories.slice(0, 7).map((c, i) => {
        const trend = !isFirstMonth && c.diffPercentage !== null
            ? `, зміна до ${period.prevMonthNameGenitive}: ${c.diff > 0 ? '+' : ''}${c.diff.toFixed(2)} грн (${c.diffPercentage}%)`
            : '';
        return `${i + 1}. ${c.category}: ${c.amount.toFixed(2)} грн (${c.sharePct}%, ${c.count} чек.${trend})`;
    }).join('\n');

    const factsLines = [];
    if (facts?.largestExpense) {
        factsLines.push(`- Найбільший чек: ${facts.largestExpense.amount.toFixed(2)} грн (${facts.largestExpense.category}, ${facts.largestExpense.pct}% витрат)`);
    }
    if (!isFirstMonth && facts?.biggestJump) {
        factsLines.push(`- Головний стрибок: ${facts.biggestJump.category} (+${facts.biggestJump.diff.toFixed(2)} грн, ${facts.biggestJump.count} чек.)`);
    } else if (facts?.mostFrequentCategory) {
        factsLines.push(`- Найчастіша категорія: ${facts.mostFrequentCategory.category} (${facts.mostFrequentCategory.count} чек., середній ${facts.mostFrequentCategory.avgCheck.toFixed(2)} грн)`);
    }

    const monthContextNote = isFirstMonth
        ? 'Це ПЕРШИЙ місяць обліку — даних за минулий місяць немає, не вигадуй порівнянь.'
        : `Є дані за минулий місяць (${period.prevMonthNameGenitive}) — можеш спиратися на реальну динаміку.`;

    const focusBlock = focusIssue
        ? `CRITICAL_FOCUS (спрацював тригер ${focusIssue.code}): ${focusIssue.summary}`
        : 'CRITICAL_FOCUS: null (місяць без критичних перекосів — поле "focus" ОБОВ\'ЯЗКОВО має бути null).';

    const prompt = `Ти — суворий, але справедливий особистий фінансовий директор (CFO).
Твоє завдання — дати короткий, об'єктивний підсумок місяця без «прожарки заради прожарки», без води та без банальних порад.

ПРАВИЛА:
- Звертайся на «ти» в чоловічому роді, пиши українською мовою, сухо, точно й по справі.
- ${monthContextNote}
- Усі витрати нижче — чисті (нетто, після віднімання повернень/сплітів і без переказів між власними рахунками).
- Оцінка місяця ВЖЕ розрахована математично (${rating !== null ? `${rating}/10` : 'не виставляється, бо доходів ще 0'}). Твій вердикт має відповідати реальній картині: якщо місяць сильний — прямо це визнай; якщо слабкий — прямо назви причину.
- ЗАБОРОНЕНО вигадувати шаблонні поради на кшталт «відкрий ощадний рахунок», «розбий категорію Інше на підкатегорії», «ходь пішки» або «відкладай 10%».
- НЕ повторюй без потреби весь список цифр, які користувач і так бачить у дашборді вище.

ДАНІ МІСЯЦЯ (${period.monthName} ${period.year}):
- Доходи: ${metrics.income.toFixed(2)} грн
- Чисті витрати: ${metrics.expense.toFixed(2)} грн${metrics.expenseSharePct !== null ? ` (${metrics.expenseSharePct}% від доходу)` : ''}
- Баланс місяця (дельта): ${metrics.delta.toFixed(2)} грн${metrics.savingsRatePct !== null ? ` (норма заощаджень: ${metrics.savingsRatePct}%)` : ''}
- Збереження (Банка): ${metrics.totalSavings.toFixed(2)} грн (зміна за місяць: ${metrics.netSavingsMonth >= 0 ? '+' : ''}${metrics.netSavingsMonth.toFixed(2)} грн)
- Чистий капітал: ${metrics.totalCapital.toFixed(2)} грн
- Активні борги: я винен ${metrics.myDebt.toFixed(2)} грн | мені винні ${metrics.debtToMe.toFixed(2)} грн
${metrics.priorMonthRefunds > 0 ? `- Повернення за минулі місяці (не дохід): ${metrics.priorMonthRefunds.toFixed(2)} грн\n` : ''}
ТОП-КАТЕГОРІЇ:
${categoriesSummary || 'Витрат немає'}

ФАКТИ З ТРАНЗАКЦІЙ:
${factsLines.join('\n') || 'Немає витрат'}

${focusBlock}

ФОРМАТ ВІДПОВІДІ — ВИНЯТКОВО JSON без markdown-обгорток:
{
  "verdict": "1–2 короткі, влучні речення: чесний підсумок місяця по суті",
  "focus": ${focusIssue ? '"1–2 конкретні речення про вказану критичну проблему та її вплив на бюджет — без води і банальщини"' : 'null'}
}`;

    try {
        const { text: rawResponse, provider } = await generateTextWithFallback(prompt, {
            timeoutMs: GEMINI_REPORT_TIMEOUT_MS
        });
        let cleanText = rawResponse.trim()
            .replace(/```json/gi, '')
            .replace(/```/g, '');

        const firstBrace = cleanText.indexOf('{');
        const lastBrace = cleanText.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace !== -1) {
            cleanText = cleanText.substring(firstBrace, lastBrace + 1);
        }

        const parsed = JSON.parse(cleanText);
        const verdict = typeof parsed?.verdict === 'string' ? parsed.verdict.trim() : '';
        if (!verdict) {
            throw new Error('Порожній вердикт у відповіді AI');
        }

        // Жорстка гарантія: якщо тригер у коді не спрацював, блок «Фокус» ніколи не виводиться.
        const focus = focusIssue && typeof parsed?.focus === 'string' && parsed.focus.trim()
            ? parsed.focus.trim()
            : null;

        return {
            success: true,
            audit: { verdict, focus },
            provider
        };
    } catch (e) {
        console.error('❌ Помилка генерації AI-аудиту:', e);
        return { success: false, error: e.message };
    }
}

module.exports = {
    generateMonthlyAudit
};