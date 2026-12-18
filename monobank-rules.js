const { matchFastPathCategory } = require('./categories');

const NOVA_POSHTA_COD_THRESHOLD_UAH = 250;

function parseCsvEnv(envValue) {
    if (!envValue || typeof envValue !== 'string') return [];
    return envValue
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
}

/**
 * 🏦 Детермінований класифікатор вебхуку Monobank ДО виклику AI.
 * @param {object} params — розібрані дані події Monobank.
 * @returns {object} План дії: ignore | cash_withdrawal | self_transfer_prompt | deterministic | ai
 */
function classifyMonobankWebhook({ account, item, amount, description, isIncome }) {
    const mainAccountId = (process.env.MONO_CARD_ACCOUNT_ID || '').trim();
    if (mainAccountId && account && account !== mainAccountId) {
        return { action: 'ignore', reason: 'non_main_account' };
    }

    const trimmedDesc = String(description || '').trim();
    const lowerDesc = trimmedDesc.toLowerCase();

    // 1. Власна Банка Monobank (тільки за списком OWN_JAR_NAMES — донати на чужі Банки не зачіпаються).
    const ownJarNames = parseCsvEnv(process.env.OWN_JAR_NAMES);
    const isOwnJar = ownJarNames.length > 0 && ownJarNames.some((jarName) => lowerDesc.includes(jarName));
    if (isOwnJar) {
        if (isIncome) {
            return {
                action: 'deterministic',
                type: 'withdraw_saving',
                category: 'Зняття зі збережень',
                workspace: 'Особисте',
                label: 'Зняття з власної Банки'
            };
        }
        return {
            action: 'deterministic',
            type: 'saving',
            category: 'Збереження',
            workspace: 'Особисте',
            label: 'Поповнення власної Банки'
        };
    }

    // 2. Сумісність зі старими парними зарахуваннями депозитів (не блокує зняття з Банки).
    if (isIncome && lowerDesc.includes('депозит')) {
        return { action: 'ignore', reason: 'deposit_inflow' };
    }

    // 3. Зняття готівки в банкоматі або вихідний переказ на власну картку NovaPay.
    const novapayOutPatterns = parseCsvEnv(process.env.NOVAPAY_OUT_PATTERNS);
    const isNovapayOut = !isIncome && novapayOutPatterns.some((p) => lowerDesc.includes(p));
    const isAtmWithdrawal = !isIncome && (
        lowerDesc.includes('зняття готівки') ||
        lowerDesc.includes('банкомат') ||
        item.mcc === 6011
    );
    if (isAtmWithdrawal || isNovapayOut) {
        return {
            action: 'cash_withdrawal',
            label: isNovapayOut ? 'Зняття готівки (NovaPay)' : 'Зняття готівки (Спліт)'
        };
    }

    // 4. Вхідний переказ від самого себе (Від: Prystupa Vadym) або поповнення через термінал.
    const selfTransferPatterns = parseCsvEnv(process.env.SELF_TRANSFER_PATTERNS);
    const isSelfTransfer = isIncome && (
        selfTransferPatterns.some((p) => lowerDesc.includes(p)) ||
        lowerDesc.includes('поповнення готівкою') ||
        lowerDesc.includes('через термінал')
    );
    if (isSelfTransfer) {
        return { action: 'self_transfer_prompt' };
    }

    // 5. Автоматичне банківське скасування / повернення (напр. "Скасування. Google").
    if (isIncome && /^(скасування|refund)[\s.:]/i.test(trimmedDesc)) {
        const matchedCat = matchFastPathCategory(trimmedDesc) || 'Інше';
        return {
            action: 'deterministic',
            type: 'refund',
            category: matchedCat,
            workspace: 'Особисте',
            label: 'Авто-повернення (Скасування)'
        };
    }

    // 6. Кешбек Monobank.
    if (isIncome && (lowerDesc.includes('кешбек') || lowerDesc.includes('cashback'))) {
        return {
            action: 'deterministic',
            type: 'income',
            category: 'Кешбек',
            workspace: 'Особисте',
            label: 'Кешбек'
        };
    }

    // 7. Нова пошта: до 250 грн → доставка автоматом, понад 250 грн → підозра на наложку.
    if (!isIncome && /(нова\s*пошта|nova\s*poshta)/i.test(trimmedDesc)) {
        if (amount <= NOVA_POSHTA_COD_THRESHOLD_UAH) {
            return {
                action: 'deterministic',
                type: 'expense',
                category: 'Пошта та доставка',
                workspace: 'Особисте'
            };
        }
        return {
            action: 'deterministic',
            type: 'expense',
            category: 'Інше',
            workspace: 'Особисте',
            hint: '📦 Схоже на наложку — зроби Reply, що всередині (можна розділити товар і доставку).'
        };
    }

    // 8. Сліпий P2P-переказ на маску картки (516874******8799) — не витрачаємо AI.
    if (!isIncome && /^\d{6}\*+\d{4}$/.test(trimmedDesc)) {
        return {
            action: 'deterministic',
            type: 'expense',
            category: 'Інше',
            workspace: 'Особисте',
            hint: '💳 Переказ на картку — зроби Reply, якщо це NovaPay, покупка, передоплата чи борг.'
        };
    }

    // 9. Fast-Path словник частих магазинів (1 мс без AI).
    if (!isIncome) {
        const fastCategory = matchFastPathCategory(trimmedDesc);
        if (fastCategory) {
            return {
                action: 'deterministic',
                type: 'expense',
                category: fastCategory,
                workspace: 'Особисте'
            };
        }
    }

    // 10. Усе інше йде на AI-класифікацію.
    return { action: 'ai' };
}

module.exports = {
    NOVA_POSHTA_COD_THRESHOLD_UAH,
    classifyMonobankWebhook
};