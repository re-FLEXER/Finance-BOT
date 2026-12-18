const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// ==========================================
// 📊 ПЕРЕРАХУНОК БАЛАНСІВ І ЧИСТОГО КАПІТАЛУ
// ==========================================
/**
 * Перераховує залишки, заощадження, борги й капітал за активними записами.
 * @param {object} [client=prisma] — екземпляр Prisma або транзакційний клієнт.
 * @param {{testOnly?: boolean}} [options] — режим ізольованої тестової пісочниці.
 * @returns {Promise<object>} Сукупні показники особистих фінансів і проєктів.
 */
async function getStatsData(client = prisma, { testOnly = false } = {}) {
    // 📥 Завантажуємо лише активні записи потрібного контуру; усі суми ведемо в копійках.
    const allTransactions = await client.transaction.findMany({
        where: { is_deleted: false, is_test: testOnly }
    });

    let initBalance = 0;
    let initSaving = 0;
    let pIncome = 0, pExpense = 0, pRefund = 0, pSaving = 0, pWithdraw = 0;
    let wIncome = 0, wExpense = 0, wRefund = 0;
    let iOweTotal = 0, payDebtTotal = 0;
    let oweMeTotal = 0, getDebtTotal = 0;

    let cardBalance = 0;
    let cashBalance = 0;

    // 🧮 Розкладаємо транзакції на особисті/проєктні потоки та оновлюємо джерела коштів.
    allTransactions.forEach(t => {
        const amount = Math.round(Number(t.amount) * 100);
        const source = t.source || 'card';
        const addToSource = (delta) => {
            if (source === 'cash') cashBalance += delta;
            else cardBalance += delta;
        };

        if (t.type === 'init_balance') {
            initBalance += amount;
            cardBalance += amount;
        } else if (t.type === 'init_saving') {
            initSaving += amount;
        } else if (t.type === 'transfer') {
            if (source === 'card' && t.toSource === 'cash') {
                cardBalance -= amount;
                cashBalance += amount;
            } else if (source === 'cash' && t.toSource === 'card') {
                cashBalance -= amount;
                cardBalance += amount;
            }
        } else if (t.type === 'withdraw_saving') {
            pWithdraw += amount;
            addToSource(amount);
        } else if (t.workspace === 'Проєкт') {
            if (t.type === 'income') {
                wIncome += amount;
                addToSource(amount);
            } else if (t.type === 'expense') {
                wExpense += amount;
                addToSource(-amount);
            } else if (t.type === 'refund') {
                wRefund += amount;
                addToSource(amount);
            }
        } else {
            if (t.type === 'income') {
                pIncome += amount;
                addToSource(amount);
            } else if (t.type === 'expense') {
                pExpense += amount;
                addToSource(-amount);
            } else if (t.type === 'refund') {
                pRefund += amount;
                addToSource(amount);
            } else if (t.type === 'saving') {
                pSaving += amount;
                addToSource(-amount);
            } else if (t.type === 'i_owe') {
                iOweTotal += amount;
            } else if (t.type === 'take_debt') {
                iOweTotal += amount;
                addToSource(amount);
            } else if (t.type === 'pay_debt') {
                payDebtTotal += amount;
                addToSource(-amount);
            } else if (t.type === 'owe_me') {
                oweMeTotal += amount;
                addToSource(-amount);
            } else if (t.type === 'get_debt') {
                getDebtTotal += amount;
                addToSource(amount);
            }
        }
    });

    // ⚖️ Виводимо чисті залишки, а потім переводимо копійки назад у гривні.
    const netPExpense = Math.max(0, pExpense - pRefund);
    const netWExpense = Math.max(0, wExpense - wRefund);
    const workProfit = wIncome - netWExpense;
    const currentIOwe = Math.max(0, iOweTotal - payDebtTotal);
    const currentOweMe = Math.max(0, oweMeTotal - getDebtTotal);
    const totalSavings = initSaving + pSaving - pWithdraw;
    const totalCapital = cardBalance + cashBalance + totalSavings + currentOweMe - currentIOwe;
    const toMoney = cents => cents / 100;

    return {
        initBalance: toMoney(initBalance),
        pIncome: toMoney(pIncome),
        pExpense: toMoney(netPExpense),
        pRefund: toMoney(pRefund),
        pSaving: toMoney(totalSavings),
        wIncome: toMoney(wIncome),
        wExpense: toMoney(netWExpense),
        wRefund: toMoney(wRefund),
        currentIOwe: toMoney(currentIOwe),
        currentOweMe: toMoney(currentOweMe),
        workProfit: toMoney(workProfit),
        personalBalance: toMoney(cardBalance),
        totalCapital: toMoney(totalCapital),
        iOweTotal: toMoney(iOweTotal),
        payDebtTotal: toMoney(payDebtTotal),
        cardBalance: toMoney(cardBalance),
        cashBalance: toMoney(cashBalance)
    };
}

// 📦 Prisma-клієнт і спільний розрахунок для команд, аналітики та звітів.
module.exports = { prisma, getStatsData };