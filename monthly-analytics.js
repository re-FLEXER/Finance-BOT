const { prisma, getStatsData } = require('./stats-engine');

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

// ==========================================
// 📊 ЗБІР МЕТРИК, БОРГІВ ТА ДИНАМІКИ КАТЕГОРІЙ
// ==========================================
/**
 * 📊 Збирає чисті показники поточного місяця, залишки, борги та динаміку категорій.
 * @param {{testOnly?: boolean}} [options] — режим ізольованої тестової пісочниці.
 * @returns {Promise<{isFirstMonth: boolean, metrics: object, topCategories: Array<object>}>}
 */
async function getMonthlyAnalyticsData({ testOnly = false } = {}) {
    const { currentMonth, previousMonth } = getMonthRanges();
    const baseFilter = { is_deleted: false, is_test: testOnly };

    const [
        incomeAgg,
        savingAgg,
        globalStats,
        currentExpGroups,
        currentRefGroups,
        previousExpGroups,
        previousRefGroups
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
        })
    ]);

    const currentNet = buildNetCategoryMap(currentExpGroups, currentRefGroups);
    const previousNet = buildNetCategoryMap(previousExpGroups, previousRefGroups);

    const income = Number(incomeAgg._sum.amount || 0);
    const expense = currentNet.totalNetExpense;
    const priorMonthRefunds = currentNet.priorMonthRefunds;
    const savings = Number(savingAgg._sum.amount || 0);
    const delta = Math.round((income - expense) * 100) / 100;

    const myDebt = globalStats.currentIOwe;
    const debtToMe = globalStats.currentOweMe;
    const cardBalance = globalStats.cardBalance;
    const cashBalance = globalStats.cashBalance;
    const totalCapital = globalStats.totalCapital;

    const topCategoriesWithTrend = Object.entries(currentNet.netMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([catName, currentAmount]) => {
            const previousAmount = previousNet.netMap[catName] || 0;
            const diff = Math.round((currentAmount - previousAmount) * 100) / 100;

            return {
                category: catName,
                amount: currentAmount,
                prevAmount: previousAmount,
                diff,
                diffPercentage: previousAmount > 0 ? ((diff / previousAmount) * 100).toFixed(1) : null
            };
        });

    return {
        isFirstMonth: Object.keys(previousNet.netMap).length === 0,
        metrics: {
            income,
            expense,
            priorMonthRefunds,
            delta,
            savings,
            myDebt,
            debtToMe,
            cardBalance,
            cashBalance,
            totalCapital
        },
        topCategories: topCategoriesWithTrend
    };
}

module.exports = {
    getMonthlyAnalyticsData
};