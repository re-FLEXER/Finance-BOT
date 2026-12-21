const { prisma, getStatsData } = require('./stats-engine');

const MONTHS_NOMINATIVE = [
    'січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
    'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'
];

const MONTHS_GENITIVE = [
    'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
    'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'
];

// Базові обов'язкові категорії не тригерять попередження про «перекіс лайфстайлу».
const BASE_EXPENSE_CATEGORIES = new Set([
    'Продукти',
    'Транспорт',
    'Побут та дім',
    "Здоров'я",
    'Комунальні',
    "Підписки та зв'язок",
    'Комісії банку',
    'Доставка',
    'Навчання',
    'Спорт'
]);

// ==========================================
// 📅 МЕЖІ ПОТОЧНОГО ТА ПОПЕРЕДНЬОГО МІСЯЦІВ
// ==========================================
function getMonthRanges() {
    const now = new Date();

    const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const endOfCurrentMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const startOfPreviousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const endOfPreviousMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

    return {
        now,
        currentMonth: { start: startOfCurrentMonth, end: endOfCurrentMonth },
        previousMonth: { start: startOfPreviousMonth, end: endOfPreviousMonth }
    };
}

/**
 * 🧮 Зводить витрати та повернення по категоріях у чисті (нетто) суми.
 * Якщо повернень у категорії більше, ніж витрат за цей місяць (міжмісячне повернення),
 * категорія обнуляється, а надлишок переноситься в priorMonthRefunds.
 */
function buildNetCategoryMap(expenseGroups, refundGroups) {
    const expCents = {};
    const refCents = {};

    expenseGroups.forEach(item => {
        expCents[item.category] = Math.round(Number(item._sum.amount || 0) * 100);
    });
    refundGroups.forEach(item => {
        refCents[item.category] = Math.round(Number(item._sum.amount || 0) * 100);
    });

    const allCats = new Set([...Object.keys(expCents), ...Object.keys(refCents)]);
    const netMap = {};
    let totalNetExpenseCents = 0;
    let priorMonthRefundsCents = 0;

    allCats.forEach(cat => {
        const diff = (expCents[cat] || 0) - (refCents[cat] || 0);
        if (diff > 0) {
            netMap[cat] = diff / 100;
            totalNetExpenseCents += diff;
        } else if (diff < 0) {
            priorMonthRefundsCents += Math.abs(diff);
        }
    });

    return {
        netMap,
        totalNetExpense: totalNetExpenseCents / 100,
        priorMonthRefunds: priorMonthRefundsCents / 100
    };
}

/**
 * 🎯 Детермінований розрахунок чесної оцінки місяця (1–10) без суб'єктивності AI.
 * Якщо доходів у місяці ще немає — повертає null.
 */
function computeMonthlyRating({ income, expense, netSavingsMonth, myDebt, newDebtThisMonth, paidDebtThisMonth }) {
    if (income <= 0) return null;

    const remainingPct = ((income - expense) / income) * 100;
    let score;
    if (remainingPct >= 40) score = 8;
    else if (remainingPct >= 30) score = 7;
    else if (remainingPct >= 20) score = 6;
    else if (remainingPct >= 10) score = 5;
    else if (remainingPct >= 3) score = 4;
    else if (remainingPct >= 0) score = 3;
    else if (remainingPct >= -15) score = 2;
    else score = 1;

    // Бонус за поповнення збережень за місяць
    if (netSavingsMonth >= income * 0.2) score += 2;
    else if (netSavingsMonth > 0) score += 1;

    // Штрафи за проїдання подушки або ігнорування боргів
    if (netSavingsMonth < 0) score -= 1;
    if (newDebtThisMonth > 0 || (myDebt > 0 && expense > income * 0.8 && paidDebtThisMonth === 0)) {
        score -= 1;
    }

    return Math.min(10, Math.max(1, score));
}

/**
 * 🚨 Визначає, чи є цього місяця реальна критична проблема для блоку «⚠️ Фокус».
 * Якщо місяць здоровий — повертає null (блок у звіті не показується).
 */
function detectCriticalFocus({
    income,
    expense,
    delta,
    netSavingsMonth,
    myDebt,
    paidDebtThisMonth,
    topCategories,
    isFirstMonth
}) {
    const topNonBase = topCategories.find(c => !BASE_EXPENSE_CATEGORIES.has(c.category)) || null;

    if (income > 0 && expense > income) {
        const deficit = Math.abs(delta);
        const spentPct = Math.round((expense / income) * 100);
        return {
            code: 'DEFICIT',
            summary: `Витрати перевищили доходи на ${deficit.toFixed(2)} грн (${spentPct}% від доходу)` +
                (topCategories[0] ? `; найбільша стаття — ${topCategories[0].category} (${topCategories[0].amount.toFixed(2)} грн, ${topCategories[0].sharePct}%)` : '')
        };
    }

    if (income > 0 && (expense / income) >= 0.85) {
        const spentPct = Math.round((expense / income) * 100);
        return {
            code: 'NEAR_ZERO',
            summary: `Витрачено ${spentPct}% доходу (залишилось лише ${delta.toFixed(2)} грн)` +
                (topNonBase ? `; найбільша небазова стаття — ${topNonBase.category} (${topNonBase.amount.toFixed(2)} грн, ${topNonBase.sharePct}% витрат)` : '')
        };
    }

    if (netSavingsMonth < 0) {
        return {
            code: 'SAVINGS_DRAIN',
            summary: `Зі збережень (Банки) за місяць знято на ${Math.abs(netSavingsMonth).toFixed(2)} грн більше, ніж поповнено`
        };
    }

    if (myDebt > 0 && paidDebtThisMonth === 0) {
        return {
            code: 'UNPAID_DEBT',
            summary: `Є активний борг ${myDebt.toFixed(2)} грн, але за весь місяць не погашено жодної гривні`
        };
    }

    const heavySpike = topCategories.find(c => {
        if (BASE_EXPENSE_CATEGORIES.has(c.category)) return false;
        const isHeavyShare = c.amount >= 1500 && c.sharePct >= 30;
        const isSharpGrowth = !isFirstMonth && c.prevAmount > 0 && c.diff >= 1000 && (c.diff / c.prevAmount) >= 0.5;
        return isHeavyShare || isSharpGrowth;
    });

    if (heavySpike) {
        const growthPart = (!isFirstMonth && heavySpike.diffPercentage !== null && heavySpike.diff > 0)
            ? `, +${heavySpike.diff.toFixed(2)} грн (+${heavySpike.diffPercentage}%) до минулого місяця`
            : '';
        return {
            code: 'CATEGORY_SPIKE',
            summary: `Категорія «${heavySpike.category}» забрала ${heavySpike.amount.toFixed(2)} грн (${heavySpike.sharePct}% усіх витрат${growthPart})`
        };
    }

    return null;
}

// ==========================================
// 📊 ЗБІР МЕТРИК, БОРГІВ, ФАКТІВ ТА ДИНАМІКИ КАТЕГОРІЙ
// ==========================================
/**
 * 📊 Збирає чисті показники поточного місяця, оцінку, реальні факти з БД та динаміку категорій.
 * @param {{testOnly?: boolean}} [options] — режим ізольованої тестової пісочниці.
 */
async function getMonthlyAnalyticsData({ testOnly = false } = {}) {
    const { now, currentMonth, previousMonth } = getMonthRanges();
    const baseFilter = { is_deleted: false, is_test: testOnly };

    const [
        incomeAgg,
        savingAgg,
        globalStats,
        currentExpGroups,
        currentRefGroups,
        previousExpGroups,
        previousRefGroups,
        currentMonthTx
    ] = await Promise.all([
        prisma.transaction.aggregate({
            _sum: { amount: true },
            where: { ...baseFilter, type: 'income', createdAt: { gte: currentMonth.start, lte: currentMonth.end } }
        }),
        prisma.transaction.aggregate({
            _sum: { amount: true },
            where: { ...baseFilter, type: 'saving', createdAt: { gte: currentMonth.start, lte: currentMonth.end } }
        }),
        getStatsData(prisma, { testOnly }),
        prisma.transaction.groupBy({
            by: ['category'],
            _sum: { amount: true },
            where: { ...baseFilter, type: 'expense', createdAt: { gte: currentMonth.start, lte: currentMonth.end } }
        }),
        prisma.transaction.groupBy({
            by: ['category'],
            _sum: { amount: true },
            where: { ...baseFilter, type: 'refund', createdAt: { gte: currentMonth.start, lte: currentMonth.end } }
        }),
        prisma.transaction.groupBy({
            by: ['category'],
            _sum: { amount: true },
            where: { ...baseFilter, type: 'expense', createdAt: { gte: previousMonth.start, lte: previousMonth.end } }
        }),
        prisma.transaction.groupBy({
            by: ['category'],
            _sum: { amount: true },
            where: { ...baseFilter, type: 'refund', createdAt: { gte: previousMonth.start, lte: previousMonth.end } }
        }),
        prisma.transaction.findMany({
            where: { ...baseFilter, createdAt: { gte: currentMonth.start, lte: currentMonth.end } }
        })
    ]);

    const currentNet = buildNetCategoryMap(currentExpGroups, currentRefGroups);
    const previousNet = buildNetCategoryMap(previousExpGroups, previousRefGroups);

    // 🔎 Витягуємо додаткові факти прямо з транзакцій поточного місяця.
    let withdrawalsCents = 0;
    let newDebtCents = 0;
    let paidDebtCents = 0;
    const expenseCountByCat = {};
    let largestExpenseTx = null;

    (currentMonthTx || []).forEach(t => {
        const amt = Number(t.amount || 0);
        const cents = Math.round(amt * 100);

        if (t.type === 'withdraw_saving') {
            withdrawalsCents += cents;
        } else if (t.type === 'i_owe' || t.type === 'take_debt') {
            newDebtCents += cents;
        } else if (t.type === 'pay_debt') {
            paidDebtCents += cents;
        } else if (t.type === 'expense' && (currentNet.netMap[t.category] || 0) > 0) {
            expenseCountByCat[t.category] = (expenseCountByCat[t.category] || 0) + 1;
            if (!largestExpenseTx || amt > largestExpenseTx.amount) {
                largestExpenseTx = {
                    amount: amt,
                    category: t.category,
                    description: t.description || ''
                };
            }
        }
    });

    const income = Number(incomeAgg._sum.amount || 0);
    const expense = currentNet.totalNetExpense;
    const priorMonthRefunds = currentNet.priorMonthRefunds;
    const savings = Number(savingAgg._sum.amount || 0);
    const withdrawals = withdrawalsCents / 100;
    const netSavingsMonth = Math.round((savings - withdrawals) * 100) / 100;
    const newDebtThisMonth = newDebtCents / 100;
    const paidDebtThisMonth = paidDebtCents / 100;
    const delta = Math.round((income - expense) * 100) / 100;
    const expenseSharePct = income > 0 ? Math.round((expense / income) * 100) : null;
    const savingsRatePct = income > 0 ? Math.round((delta / income) * 100) : null;

    const myDebt = globalStats.currentIOwe;
    const debtToMe = globalStats.currentOweMe;
    const cardBalance = globalStats.cardBalance;
    const cashBalance = globalStats.cashBalance;
    const totalSavings = globalStats.pSaving;
    const totalCapital = globalStats.totalCapital;
    const isFirstMonth = Object.keys(previousNet.netMap).length === 0;

    const topCategoriesWithTrend = Object.entries(currentNet.netMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([catName, currentAmount]) => {
            const previousAmount = previousNet.netMap[catName] || 0;
            const diff = Math.round((currentAmount - previousAmount) * 100) / 100;
            const count = expenseCountByCat[catName] || 0;

            return {
                category: catName,
                amount: currentAmount,
                prevAmount: previousAmount,
                diff,
                diffPercentage: previousAmount > 0 ? ((diff / previousAmount) * 100).toFixed(1) : null,
                sharePct: expense > 0 ? Math.round((currentAmount / expense) * 100) : 0,
                count,
                avgCheck: count > 0 ? Math.round((currentAmount / count) * 100) / 100 : currentAmount
            };
        });

    const largestExpense = largestExpenseTx && expense > 0
        ? {
            amount: largestExpenseTx.amount,
            category: largestExpenseTx.category,
            description: largestExpenseTx.description,
            pct: Math.min(100, Math.round((largestExpenseTx.amount / expense) * 100))
        }
        : null;

    const mostFrequentEntry = [...topCategoriesWithTrend]
        .filter(c => c.count > 0)
        .sort((a, b) => b.count - a.count || b.amount - a.amount)[0] || null;

    const mostFrequentCategory = mostFrequentEntry
        ? {
            category: mostFrequentEntry.category,
            count: mostFrequentEntry.count,
            amount: mostFrequentEntry.amount,
            avgCheck: mostFrequentEntry.avgCheck
        }
        : null;

    const biggestJumpEntry = !isFirstMonth
        ? [...topCategoriesWithTrend]
            .filter(c => c.prevAmount > 0 && c.diff >= 100)
            .sort((a, b) => b.diff - a.diff)[0] || null
        : null;

    const biggestJump = biggestJumpEntry
        ? {
            category: biggestJumpEntry.category,
            diff: biggestJumpEntry.diff,
            diffPercentage: biggestJumpEntry.diffPercentage,
            count: biggestJumpEntry.count,
            avgCheck: biggestJumpEntry.avgCheck
        }
        : null;

    const rating = computeMonthlyRating({
        income,
        expense,
        netSavingsMonth,
        myDebt,
        newDebtThisMonth,
        paidDebtThisMonth
    });

    const focusIssue = detectCriticalFocus({
        income,
        expense,
        delta,
        netSavingsMonth,
        myDebt,
        paidDebtThisMonth,
        topCategories: topCategoriesWithTrend,
        isFirstMonth
    });

    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);

    return {
        isFirstMonth,
        period: {
            year: now.getFullYear(),
            monthIndex: now.getMonth(),
            monthName: MONTHS_NOMINATIVE[now.getMonth()],
            monthNameGenitive: MONTHS_GENITIVE[now.getMonth()],
            prevMonthNameGenitive: MONTHS_GENITIVE[prevMonthDate.getMonth()]
        },
        rating,
        metrics: {
            income,
            expense,
            priorMonthRefunds,
            delta,
            expenseSharePct,
            savingsRatePct,
            savings,
            withdrawals,
            netSavingsMonth,
            totalSavings,
            myDebt,
            debtToMe,
            cardBalance,
            cashBalance,
            totalCapital
        },
        topCategories: topCategoriesWithTrend,
        facts: {
            largestExpense,
            mostFrequentCategory,
            biggestJump
        },
        focusIssue
    };
}

module.exports = {
    getMonthlyAnalyticsData
};