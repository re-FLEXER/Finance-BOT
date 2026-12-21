const crypto = require('crypto');
const inFlightDrafts = new Set();
const { Markup } = require('telegraf');
const { prisma } = require('./stats-engine');
const { generateTextWithFallback } = require('./fallback-ai');
const {
    EXPENSE_CATEGORIES,
    INCOME_CATEGORIES,
    SERVICE_CATEGORIES,
    normalizeCategory
} = require('./categories');

const REPLY_ALLOWED_TYPES = new Set([
    'expense', 'income', 'transfer', 'refund', 'saving', 'withdraw_saving',
    'i_owe', 'take_debt', 'owe_me', 'pay_debt', 'get_debt'
]);

const PROJECT_TYPES = new Set(['income', 'expense', 'refund']);
const LOCKED_ORIGINAL_TYPES = new Set(['init_balance', 'init_saving']);

const TYPE_LABELS = {
    expense: '🔴 Витрата',
    income: '🟢 Дохід',
    transfer: '🔁 Переказ',
    refund: '↩️ Компенсація (Refund)',
    saving: '🏦 У збереження (Банка)',
    withdraw_saving: '🏦 Зняття зі збережень',
    i_owe: '⚠️ Я винен (Пасив)',
    take_debt: '🤝 Взяв гроші в борг',
    pay_debt: '💸 Погашення боргу',
    owe_me: '🤝 Позичив / Мені винні',
    get_debt: '📥 Повернули борг'
};

function formatSourceLabel(tx) {
    if (tx.type === 'transfer') {
        const from = tx.source === 'cash' ? '💵 Готівка' : '💳 Картка';
        const to = tx.toSource === 'cash' ? '💵 Готівка' : '💳 Картка';
        return `${from} ➔ ${to}`;
    }
    if (tx.type === 'saving') {
        const from = tx.source === 'cash' ? '💵 Готівка' : '💳 Картка';
        return `${from} ➔ 🏦 Банка`;
    }
    if (tx.type === 'withdraw_saving') {
        const to = tx.source === 'cash' ? '💵 Готівка' : '💳 Картка';
        return `🏦 Банка ➔ ${to}`;
    }
    return tx.source === 'cash' ? '💵 Готівка' : '💳 Картка';
}

function formatSignedUah(cents) {
    const sign = cents > 0 ? '+' : cents < 0 ? '-' : '';
    return `${sign}${(Math.abs(cents) / 100).toFixed(2)}`;
}

/**
 * 🧮 Рахує дельту балансів і статистики (у копійках) від однієї операції.
 */
function computeTxDelta(tx) {
    const amount = Math.round(Number(tx.amount) * 100);
    const source = tx.source || 'card';
    const delta = { cardCents: 0, cashCents: 0, savingCents: 0, expenseCents: 0, incomeCents: 0 };

    const addSource = (v) => {
        if (source === 'cash') delta.cashCents += v;
        else delta.cardCents += v;
    };

    switch (tx.type) {
        case 'expense':
            addSource(-amount);
            delta.expenseCents += amount;
            break;
        case 'income':
            addSource(amount);
            delta.incomeCents += amount;
            break;
        case 'refund':
            addSource(amount);
            delta.expenseCents -= amount;
            break;
        case 'transfer':
            if (source === 'card' && tx.toSource === 'cash') {
                delta.cardCents -= amount;
                delta.cashCents += amount;
            } else if (source === 'cash' && tx.toSource === 'card') {
                delta.cashCents -= amount;
                delta.cardCents += amount;
            }
            break;
        case 'saving':
            addSource(-amount);
            delta.savingCents += amount;
            break;
        case 'withdraw_saving':
            addSource(amount);
            delta.savingCents -= amount;
            break;
        case 'take_debt':
        case 'get_debt':
            addSource(amount);
            break;
        case 'pay_debt':
        case 'owe_me':
            addSource(-amount);
            break;
        default:
            break;
    }

    return delta;
}

function sumDeltas(txList) {
    return txList.reduce((acc, tx) => {
        const d = computeTxDelta(tx);
        acc.cardCents += d.cardCents;
        acc.cashCents += d.cashCents;
        acc.savingCents += d.savingCents;
        acc.expenseCents += d.expenseCents;
        acc.incomeCents += d.incomeCents;
        return acc;
    }, { cardCents: 0, cashCents: 0, savingCents: 0, expenseCents: 0, incomeCents: 0 });
}

/**
 * 🛡️ Сувора валідація плану дій (create / update / delete) від AI.
 */
function validateProposedActions(rawActions, originalTx, parseAmount) {
    if (!Array.isArray(rawActions) || rawActions.length === 0) {
        return { valid: false, error: 'AI не повернув жодної дії.' };
    }
    if (rawActions.length > 10) {
        return { valid: false, error: 'Забагато дій в одному плані (максимум 10).' };
    }

    const actions = [];
    let touchedOriginal = false;

    for (const raw of rawActions) {
        if (!raw || typeof raw !== 'object') {
            return { valid: false, error: 'Некоректна структура дії.' };
        }

        const op = raw.op;
        if (!['create', 'update', 'delete'].includes(op)) {
            return { valid: false, error: `Невідома операція: ${String(op)}` };
        }

        if (op === 'delete') {
            if (!originalTx) return { valid: false, error: 'Немає оригінальної транзакції для видалення.' };
            if (touchedOriginal) return { valid: false, error: 'Оригінальну транзакцію не можна змінити двічі.' };
            touchedOriginal = true;
            actions.push({ op: 'delete', targetId: originalTx.id });
            continue;
        }

        if (op === 'update') {
            if (!originalTx) return { valid: false, error: 'Немає оригінальної транзакції для оновлення.' };
            if (touchedOriginal) return { valid: false, error: 'Оригінальну транзакцію не можна змінити двічі.' };
            touchedOriginal = true;
        }

        const type = raw.type || (op === 'update' ? originalTx.type : undefined);
        if (!REPLY_ALLOWED_TYPES.has(type)) {
            return { valid: false, error: `Недопустимий тип операції: ${String(type)}` };
        }

        const rawAmount = raw.amount !== undefined && raw.amount !== null
            ? raw.amount
            : (op === 'update' ? Number(originalTx.amount) : null);
        const amount = parseAmount(rawAmount, { allowZero: false, allowNegative: false });
        if (amount === null) {
            return { valid: false, error: `Некоректна сума в дії (${String(rawAmount)}).` };
        }

        let source = raw.source === 'card' || raw.source === 'cash'
            ? raw.source
            : (op === 'update' ? (originalTx.source || 'card') : 'card');
        let toSource = null;

        if (type === 'transfer') {
            const dest = raw.toSource === 'card' || raw.toSource === 'cash'
                ? raw.toSource
                : (source === 'card' ? 'cash' : 'card');
            if (dest === source) {
                return { valid: false, error: 'Переказ повинен мати різні source та toSource.' };
            }
            toSource = dest;
        } else if (type === 'withdraw_saving' && raw.source !== 'cash') {
            source = 'card';
        }

        const rawCategory = typeof raw.category === 'string' && raw.category.trim()
            ? raw.category.trim()
            : (op === 'update' ? originalTx.category : '');
        const category = normalizeCategory(rawCategory, type);

        const rawWorkspace = raw.workspace === 'Проєкт' || raw.workspace === 'Особисте'
            ? raw.workspace
            : (op === 'update' ? (originalTx.workspace || 'Особисте') : 'Особисте');
        const workspace = PROJECT_TYPES.has(type) ? rawWorkspace : 'Особисте';

        const description = typeof raw.description === 'string' && raw.description.trim()
            ? raw.description.trim().slice(0, 500)
            : (op === 'update' ? (originalTx.description || '') : 'Корекція');

        actions.push({
            op,
            ...(op === 'update' ? { targetId: originalTx.id } : {}),
            type,
            amount,
            source,
            toSource,
            category,
            workspace,
            description
        });
    }

    return { valid: true, actions };
}

/**
 * 🤖 Просить AI скласти JSON-план виправлення/розбиття транзакції (або уточнити чернетку).
 */
async function planReplyFix({ originalTx, previousActions, userReply, parseAmount }) {
    const originalContext = originalTx
        ? JSON.stringify({
            id: originalTx.id,
            type: originalTx.type,
            amount: Number(originalTx.amount),
            source: originalTx.source || 'card',
            toSource: originalTx.toSource || null,
            category: originalTx.category,
            workspace: originalTx.workspace || 'Особисте',
            description: originalTx.description || '',
            isFromBank: Boolean(originalTx.monoId)
        })
        : 'null (це нова чернетка з текстового вводу)';

    const prevPlanBlock = previousActions
        ? `\nПОПЕРЕДНІЙ ПЛАН ЧЕРНЕТКИ (користувач робить уточнення поверх нього — виправ його згідно нового прохання):\n${JSON.stringify(previousActions)}\n`
        : '';

    const prompt = `Ти — точний фінансовий бухгалтер для Telegram-бота.
Користувач зробив Reply з уточненням життєвої ситуації. Розклади це на строгий JSON-план дій (actions).

ОРИГІНАЛЬНА ТРАНЗАКЦІЯ В БАЗІ:
${originalContext}
${prevPlanBlock}
УТОЧНЕННЯ КОРИСТУВАЧА:
${JSON.stringify(userReply)}

ДОЗВОЛЕНІ ОПЕРАЦІЇ ("op"):
- "update" — змінити оригінальну транзакцію (дозволено максимум 1 раз, тільки якщо є ОРИГІНАЛЬНА ТРАНЗАКЦІЯ).
- "create" — додати нову пов'язану транзакцію.
- "delete" — видалити оригінальну транзакцію (тільки якщо користувач прямо просить видалити/прибрати її).
ВАЖЛИВО: Якщо оригінальна транзакція має залишитись без змін (напр. ти оплатив -400 карткою, а тобі просто повернули 200 готівкою), НЕ включай "update" на неї — поверни тільки "create" для нової операції!

ДОЗВОЛЕНІ ТИПИ ("type"):
- "expense": реальна витрата; category СТРОГО з: ${EXPENSE_CATEGORIES.join(', ')}
- "refund": компенсація/спліт за спільну покупку або повернення від магазину (зменшує витрату по категорії, дохід=0); category СТРОГО з: ${EXPENSE_CATEGORIES.join(', ')}
- "income": реальний дохід; category СТРОГО з: ${INCOME_CATEGORIES.join(', ')}
- "transfer": переміщення між "card" та "cash" (обов'язково source і toSource); category: "Переказ" або "Зняття готівки"
- "saving": переказ у власну Банку / купівля валюти в заначку; category: "Збереження"
- "withdraw_saving": зняття зі збережень на картку; category: "Зняття зі збережень"
- "i_owe" / "take_debt" / "pay_debt" / "owe_me" / "get_debt": борги; category: "Борг" (де take_debt = отримав живі гроші в борг, pay_debt = віддав борг або купив в рахунок боргу, owe_me = дав у борг / заплатив за друга, get_debt = повернули борг)

ПРИКЛАДИ (FEW-SHOT):
1) Оригінал: expense 400 card "IQ Pizza". Reply: "це на двох, Діана віддала 200 готівкою"
   → {"explanation":"Залишаю оплату 400 з картки та додаю повернення 200 готівкою (чиста витрата 200 грн).","actions":[{"op":"create","type":"refund","amount":200,"source":"cash","toSource":null,"category":"Кафе та ресторани","workspace":"Особисте","description":"Діана повернула половину за піцу"}]}
2) Оригінал: income 200 card "Від: Діана". Reply: "це за піцу"
   → {"explanation":"Переводжу +200 грн із доходу в компенсацію (refund) по Кафе та ресторани.","actions":[{"op":"update","type":"refund","amount":200,"source":"card","toSource":null,"category":"Кафе та ресторани","workspace":"Особисте","description":"Повернення за піцу"}]}
3) Оригінал: income 400 card "Від: Діана". Reply: "скинула 400 наперед на піцу, піца вийшла 384, 16 решта мені"
   → {"explanation":"384 грн оформлюю як компенсацію за піцу, а 16 грн решти — як дохід.","actions":[{"op":"update","type":"refund","amount":384,"source":"card","toSource":null,"category":"Кафе та ресторани","workspace":"Особисте","description":"Оплата за піцу від Діани"},{"op":"create","type":"income","amount":16,"source":"card","toSource":null,"category":"Інше","workspace":"Особисте","description":"Решта від піци"}]}
4) Оригінал: expense 400 card "Переказ". Reply: "оплатив мамину посилку, вона дала 500 налом"
   → {"explanation":"400 грн переводжу в переказ card → cash (витрата 0), а 100 грн плюсу записую як дохід готівкою.","actions":[{"op":"update","type":"transfer","amount":400,"source":"card","toSource":"cash","category":"Переказ","workspace":"Особисте","description":"Транзит за мамину посилку"},{"op":"create","type":"income","amount":100,"source":"cash","toSource":null,"category":"Інше","workspace":"Особисте","description":"Решта від мами за посилку"}]}
5) Оригінал: expense 1777.78 card "Нова пошта". Reply: "куртка 1650, решта доставка"
   → {"explanation":"Розділяю наложку на Одяг та взуття (1650) і Пошта та доставка (127.78).","actions":[{"op":"update","type":"expense","amount":1650,"source":"card","toSource":null,"category":"Одяг та взуття","workspace":"Особисте","description":"Куртка (наложка Нова пошта)"},{"op":"create","type":"expense","amount":127.78,"source":"card","toSource":null,"category":"Пошта та доставка","workspace":"Особисте","description":"Доставка Нової пошти"}]}
6) Оригінал: expense 600 card "АТБ". Reply: "ще 400 докинув готівкою"
   → {"explanation":"Залишаю 600 грн з картки та додаю 400 грн готівкою.","actions":[{"op":"create","type":"expense","amount":400,"source":"cash","toSource":null,"category":"Продукти","workspace":"Особисте","description":"Доплата готівкою в АТБ"}]}
7) Оригінал: expense 600 card "Ресторан". Reply: "300 мої, 300 заплатив за друга, віддасть пізніше"
   → {"explanation":"Зменшую твою витрату до 300 грн і фіксую борг друга 300 грн (owe_me).","actions":[{"op":"update","type":"expense","amount":300,"source":"card","toSource":null,"category":"Кафе та ресторани","workspace":"Особисте","description":"Моя частина в ресторані"},{"op":"create","type":"owe_me","amount":300,"source":"card","toSource":null,"category":"Борг","workspace":"Особисте","description":"Заплатив за друга в ресторані"}]}
8) Оригінал: expense 400 card "Аптека". Reply: "купив мамі ліки в рахунок мого боргу"
   → {"explanation":"Переводжу 400 грн у погашення боргу (pay_debt), витрата = 0.","actions":[{"op":"update","type":"pay_debt","amount":400,"source":"card","toSource":null,"category":"Борг","workspace":"Особисте","description":"Взаємозалік боргу (ліки мамі)"}]}
9) Оригінал: expense 2000 card "517547******1703". Reply: "зняв готівку через новапей"
   → {"explanation":"Переводжу у переказ card → cash (витрата = 0).","actions":[{"op":"update","type":"transfer","amount":2000,"source":"card","toSource":"cash","category":"Зняття готівки","workspace":"Особисте","description":"Зняття готівки через NovaPay"}]}

СЛУЖБОВІ КАТЕГОРІЇ: ${SERVICE_CATEGORIES.join(', ')}.
Поверни ВИКЛЮЧНО JSON:
{"explanation": "коротко українською (1 речення)", "actions": [ ... ]}`;

    const { text: rawResponse, provider } = await generateTextWithFallback(prompt);
    const cleanJson = rawResponse.trim().replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanJson);

    const validation = validateProposedActions(parsed.actions, originalTx, parseAmount);
    if (!validation.valid) {
        return { ok: false, error: validation.error, provider };
    }

    return {
        ok: true,
        explanation: typeof parsed.explanation === 'string' ? parsed.explanation.trim().slice(0, 300) : '',
        actions: validation.actions,
        provider
    };
}

/**
 * 🧾 Формує компактний Diff-Preview із 3 блоками (Було / Стане / Вплив на баланси) + попередження банку.
 */
function formatDiffPreview({ originalTx, actions, explanation, escapeHtml }) {
    const lines = ['📝 <b>ПЕРЕВІР ПЛАН ЗМІН (ЧЕРНЕТКА)</b>', '━━━━━━━━━━━━━━━━━━━'];

    if (explanation) {
        lines.push(`💡 <i>${escapeHtml(explanation)}</i>\n`);
    }

    if (originalTx) {
        const origLabel = TYPE_LABELS[originalTx.type] || originalTx.type;
        lines.push(
            `📌 <b>БУЛО:</b>\n` +
            `• ${origLabel} | <code>${Number(originalTx.amount).toFixed(2)}</code> грн | ${formatSourceLabel(originalTx)}\n` +
            `  🏷 ${escapeHtml(originalTx.category)} — <i>${escapeHtml(originalTx.description || 'без опису')}</i>\n`
        );
    }

    lines.push('✨ <b>СТАНЕ:</b>');
    actions.forEach((act, idx) => {
        if (act.op === 'delete') {
            lines.push(`${idx + 1}. 🗑 <b>Видалити</b> оригінальну транзакцію`);
            return;
        }
        const opIcon = act.op === 'update' ? '✏️ Оновити' : '➕ Додати';
        const typeLabel = TYPE_LABELS[act.type] || act.type;
        const wsTag = act.workspace === 'Проєкт' ? ' [💼 Проєкт]' : '';
        lines.push(
            `${idx + 1}. ${opIcon}: ${typeLabel}${wsTag}\n` +
            `   💵 <code>${Number(act.amount).toFixed(2)}</code> грн (${formatSourceLabel(act)}) | 🏷 ${escapeHtml(act.category)}\n` +
            `   📝 <i>${escapeHtml(act.description)}</i>`
        );
    });

    // 🧮 Рахуємо підсумковий стан після застосування дій.
    const hasOriginalMod = actions.some((a) => a.op === 'update' || a.op === 'delete');
    const resultingTxs = [];
    if (originalTx && !hasOriginalMod) {
        resultingTxs.push({
            type: originalTx.type,
            amount: Number(originalTx.amount),
            source: originalTx.source || 'card',
            toSource: originalTx.toSource || null
        });
    }
    actions.forEach((a) => {
        if (a.op !== 'delete') resultingTxs.push(a);
    });

    const net = sumDeltas(resultingTxs);
    const impactParts = [
        `💳 Картка: <code>${formatSignedUah(net.cardCents)}</code>`,
        `💵 Готівка: <code>${formatSignedUah(net.cashCents)}</code>`
    ];
    if (net.savingCents !== 0) {
        impactParts.push(`🏦 Банка: <code>${formatSignedUah(net.savingCents)}</code>`);
    }
    impactParts.push(`🔴 Витрати: <code>${formatSignedUah(net.expenseCents)}</code>`);
    impactParts.push(`🟢 Доходи: <code>${formatSignedUah(net.incomeCents)}</code>`);

    lines.push(`\n📊 <b>ПІДСУМОК ОПЕРАЦІЇ:</b>\n${impactParts.join(' | ')}`);

    // ⚠️ Контроль банківської суми: якщо це чек Monobank і рух по картці не збігається з банком.
    if (originalTx?.monoId) {
        const origCardCents = computeTxDelta({
            type: originalTx.type,
            amount: Number(originalTx.amount),
            source: originalTx.source || 'card',
            toSource: originalTx.toSource || null
        }).cardCents;
        if (net.cardCents !== origCardCents) {
            const diffCents = net.cardCents - origCardCents;
            lines.push(
                `\n⚠️ <b>Перевір суму по картці!</b> У Monobank: <code>${formatSignedUah(origCardCents)}</code> грн, ` +
                `у плані: <code>${formatSignedUah(net.cardCents)}</code> грн (різниця <code>${formatSignedUah(diffCents)}</code> грн).`
            );
        }
    }

    lines.push('\n<i>Якщо AI помилився — зроби Reply на це повідомлення з уточненням.</i>');
    return lines.join('\n');
}

/**
 * 💾 Створює (або оновлює) PendingDraft у PostgreSQL і показує Diff-Preview із кнопками ✅ / ❌.
 */
async function createOrUpdateDraftPreview({
    ctx,
    existingDraft = null,
    originalTx = null,
    actions,
    explanation = '',
    isTest = false,
    escapeHtml
}) {
    const chatId = BigInt(ctx.chat.id);
    let draft;

    if (existingDraft) {
        draft = await prisma.pendingDraft.update({
            where: { id: existingDraft.id },
            data: { proposedActions: actions }
        });
    } else {
        draft = await prisma.pendingDraft.create({
            data: {
                chatId,
                originalTxId: originalTx ? originalTx.id : null,
                proposedActions: actions,
                status: 'PENDING',
                is_test: Boolean(isTest || originalTx?.is_test)
            }
        });
    }

    const previewHtml = formatDiffPreview({ originalTx, actions, explanation, escapeHtml });
    const keyboard = Markup.inlineKeyboard([
        [
            Markup.button.callback('✅ Підтвердити', `draft_ok_${draft.id}`),
            Markup.button.callback('❌ Скасувати', `draft_no_${draft.id}`)
        ]
    ]);

    const sentMsg = await ctx.replyWithHTML(previewHtml, keyboard);
    if (sentMsg?.message_id) {
        draft = await prisma.pendingDraft.update({
            where: { id: draft.id },
            data: { previewMessageId: sentMsg.message_id }
        });
    }

    return draft;
}

/**
 * ✅ Атомарно застосовує підтверджену чернетку (draft_ok_<id>) через Serializable транзакцію.
 */
async function commitPendingDraft({ draftId, confirmMessageId, runSerializableTransaction, parseAmount }) {
    if (inFlightDrafts.has(draftId)) {
        return { ok: false, reason: 'already_processed', status: 'PROCESSING' };
    }
    inFlightDrafts.add(draftId);

    try {
        return await runSerializableTransaction(async (tx) => {
            const claimed = await tx.pendingDraft.updateMany({
                where: { id: draftId, status: 'PENDING' },
                data: { status: 'CONFIRMED' }
            });
            if (claimed.count === 0) {
                const existing = await tx.pendingDraft.findUnique({ where: { id: draftId } });
                if (!existing) return { ok: false, reason: 'not_found' };
                return { ok: false, reason: 'already_processed', status: existing.status };
            }

            const draft = await tx.pendingDraft.findUnique({ where: { id: draftId } });

            let originalTx = null;
            if (draft.originalTxId) {
                originalTx = await tx.transaction.findUnique({ where: { id: draft.originalTxId } });
                if (!originalTx || originalTx.is_deleted) {
                    await tx.pendingDraft.update({ where: { id: draft.id }, data: { status: 'CANCELLED' } });
                    return { ok: false, reason: 'original_missing' };
                }
            }

            const validation = validateProposedActions(draft.proposedActions, originalTx, parseAmount);
            if (!validation.valid) {
                await tx.pendingDraft.update({ where: { id: draft.id }, data: { status: 'CANCELLED' } });
                return { ok: false, reason: 'invalid_actions', error: validation.error };
            }

            const actions = validation.actions;
            const needsBatch = actions.length > 1 || Boolean(originalTx);
            const batchId = needsBatch ? crypto.randomUUID() : null;

            const previousState = originalTx
                ? {
                    appliedBatchId: batchId,
                    confirmedAt: Date.now(),
                    wasDeleteOnly: actions.length === 1 && actions[0].op === 'delete',
                    original: {
                        id: originalTx.id,
                        type: originalTx.type,
                        amount: Number(originalTx.amount),
                        source: originalTx.source || 'card',
                        toSource: originalTx.toSource || null,
                        category: originalTx.category,
                        description: originalTx.description,
                        workspace: originalTx.workspace || 'Особисте',
                        batchId: originalTx.batchId || null
                    }
                }
                : null;

            const appliedTxs = [];
            let deletedOriginal = false;

            for (const act of actions) {
                if (act.op === 'delete') {
                    await tx.transaction.update({
                        where: { id: originalTx.id },
                        data: { is_deleted: true, batchId }
                    });
                    deletedOriginal = true;
                } else if (act.op === 'update') {
                    const updated = await tx.transaction.update({
                        where: { id: originalTx.id },
                        data: {
                            type: act.type,
                            amount: act.amount,
                            source: act.source,
                            toSource: act.toSource,
                            category: act.category,
                            workspace: act.workspace,
                            description: act.description,
                            batchId
                        }
                    });
                    appliedTxs.push({ op: 'update', tx: updated });
                } else if (act.op === 'create') {
                    const created = await tx.transaction.create({
                        data: {
                            type: act.type,
                            amount: act.amount,
                            source: act.source,
                            toSource: act.toSource,
                            category: act.category,
                            workspace: act.workspace,
                            description: act.description,
                            batchId,
                            is_test: Boolean(draft.is_test),
                            ...(confirmMessageId && !originalTx && actions.length === 1
                                ? { telegramMessageId: confirmMessageId }
                                : {})
                        }
                    });
                    appliedTxs.push({ op: 'create', tx: created });
                }
            }

            await tx.pendingDraft.update({
                where: { id: draft.id },
                data: { status: 'CONFIRMED', previousState }
            });

            return { ok: true, draft, appliedTxs, deletedOriginal, originalTx, batchId };
        });
    } finally {
        inFlightDrafts.delete(draftId);
    }
}

/**
 * ❌ Скасовує чернетку (таблиця Transaction залишається недоторканою).
 */
async function cancelPendingDraft(draftId) {
    if (inFlightDrafts.has(draftId)) {
        return { ok: false, reason: 'already_processed', status: 'PROCESSING' };
    }
    inFlightDrafts.add(draftId);

    try {
        const updated = await prisma.pendingDraft.updateMany({
            where: { id: draftId, status: 'PENDING' },
            data: { status: 'CANCELLED' }
        });
        if (updated.count === 0) {
            const existing = await prisma.pendingDraft.findUnique({ where: { id: draftId } });
            if (!existing) return { ok: false, reason: 'not_found' };
            return { ok: false, reason: 'already_processed', status: existing.status };
        }
        return { ok: true };
    } finally {
        inFlightDrafts.delete(draftId);
    }
}

module.exports = {
    LOCKED_ORIGINAL_TYPES,
    TYPE_LABELS,
    formatSourceLabel,
    computeTxDelta,
    validateProposedActions,
    planReplyFix,
    formatDiffPreview,
    createOrUpdateDraftPreview,
    commitPendingDraft,
    cancelPendingDraft
};