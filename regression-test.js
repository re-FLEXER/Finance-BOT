const util = require('util');
const load = require('./test-harness');
const assert = require('assert');

// ==========================================
// 🎨 КОМПАКТНИЙ CLI-РАННЕР (стиль Vitest)
// ==========================================
const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const C = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    cyan: '\x1b[36m'
};

const origConsole = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console)
};

const suiteResults = [];
const failedDetails = [];
let totalPass = 0;
let totalFail = 0;

function extractFailureLocation(err) {
    const lines = String(err?.stack || '').split('\n');
    const frame = lines.find(l => l.includes('regression-test.js'));
    if (!frame) return null;
    const match = frame.match(/(regression-test\.js:\d+:\d+)/);
    return match ? match[1] : frame.trim();
}

async function suite(title, fn) {
    const startedAt = Date.now();
    let sPass = 0;
    let sFail = 0;
    const verboseLines = [];
    let capturedLogs = [];

    const pushLog = (level) => (...args) => {
        const line = util.format(...args).split('\n')[0];
        if (line) capturedLogs.push(`[${level}] ${line}`);
    };

    console.log = pushLog('log');
    console.warn = pushLog('warn');
    console.error = pushLog('err');

    const t = async (name, testFn) => {
        try {
            await testFn();
            sPass++;
            totalPass++;
            if (VERBOSE) verboseLines.push(`    ${C.green}✓${C.reset} ${C.dim}${name}${C.reset}`);
        } catch (e) {
            sFail++;
            totalFail++;
            const reason = String(e?.message || e).split('\n')[0];
            if (VERBOSE) verboseLines.push(`    ${C.red}✗${C.reset} ${name} ${C.red}→ ${reason}${C.reset}`);
            failedDetails.push({
                suite: title,
                name,
                reason,
                expected: e?.expected,
                actual: e?.actual,
                hasDiff: e && ('expected' in e) && ('actual' in e),
                where: extractFailureLocation(e),
                logs: capturedLogs.slice(-5)
            });
        } finally {
            capturedLogs = [];
        }
    };

    try {
        await fn(t);
    } catch (setupErr) {
        sFail++;
        totalFail++;
        failedDetails.push({
            suite: title,
            name: '[setup] Неочікувана помилка підготовки блоку',
            reason: String(setupErr?.message || setupErr).split('\n')[0],
            hasDiff: false,
            where: extractFailureLocation(setupErr),
            logs: capturedLogs.slice(-5)
        });
    } finally {
        console.log = origConsole.log;
        console.warn = origConsole.warn;
        console.error = origConsole.error;
    }

    const ms = Date.now() - startedAt;
    const total = sPass + sFail;
    suiteResults.push({ title, sPass, sFail, total, ms });

    const badge = sFail === 0
        ? `${C.green}${C.bold}PASS${C.reset}`
        : `${C.red}${C.bold}FAIL${C.reset}`;
    const countColor = sFail === 0 ? C.green : C.red;
    const countText = `${sPass}/${total}`.padStart(5);
    const msText = `${ms}ms`.padStart(6);

    origConsole.log(`  ${badge}  ${title.padEnd(44)} ${countColor}${countText}${C.reset}  ${C.dim}${msText}${C.reset}`);
    if (VERBOSE && verboseLines.length) {
        verboseLines.forEach(line => origConsole.log(line));
    }
}

// ==========================================
// 🧰 ТЕСТОВІ ПОМІЧНИКИ ТА ПІДГОТОВКА СЦЕНАРІЇВ
// ==========================================
const mkAi = (script) => ({
    GEMINI_REPORT_TIMEOUT_MS: 5000,
    generateTextWithFallback: async (p, o) => { const r = script(p, o); if (r instanceof Error) throw r; return { text: typeof r === 'string' ? r : JSON.stringify(r), provider: 'mock' }; },
    generateChatTextWithFallback: async () => ({ text: 'ok', provider: 'mock' }),
    generateTextWithRetry: async () => ({ text: 'ok', provider: 'mock' })
});
const tick = () => new Promise(r => setImmediate(() => setImmediate(() => setImmediate(r))));
const res = () => ({ code: null, headersSent: false, status(c) { this.code = c; return this; }, sendStatus(c) { this.code = c; return this; }, send() { return this; } });
const MONO = '/monobank/:secret';
const mono = (id, amount, description, extra = {}) => ({
    params: { secret: 'm'.repeat(40) },
    ip: '1.1.1.1',
    get: () => undefined,
    body: {
        type: 'StatementItem',
        data: {
            account: 'a',
            statementItem: {
                id, time: 1760000000, description, mcc: 5411, amount,
                operationAmount: amount, currencyCode: 980, commissionRate: 0,
                cashbackAmount: 0, balance: 500000, hold: false, ...extra
            }
        }
    }
});
const intent = (obj) => mkAi((p) => (/класифікатор намірів/.test(p) ? obj : {}));

(async () => {
  const runStart = Date.now();
  origConsole.log(`\n${C.bold}${C.cyan}🧪 Finance BOT — Regression Suite${C.reset}${VERBOSE ? C.dim + ' (verbose)' + C.reset : ''}\n`);

  // ==========================================
  // 💰 A. ПЕРЕВІРКА ФОРМАТУ ГРОШОВИХ СУМ
  // ==========================================
  await suite('A) Введення сум', async (t) => {
    const { handlers, mkCtx } = load({ ai: mkAi(() => ({})) });
    for (const cmd of ['/sync 358,36', '/setbalance 450,60', '/debt 12,5 Петро', '/paydebt 100,5', '/withdraw 10,5']) {
      await t(`${cmd} (кома, як у підказці бота)`, async () => {
        const c = mkCtx(cmd);
        await handlers.commands[cmd.slice(1).split(' ')[0]](c);
        assert(!/Формат/.test(c.replies[0] || ''), 'відхилено: ' + (c.replies[0] || '').slice(0, 60));
      });
    }
    await t('/sync 358.36 (крапка) працює', async () => {
      const c = mkCtx('/sync 358.36');
      await handlers.commands.sync(c);
      assert(!/Формат/.test(c.replies[0] || ''));
    });
    await t('/sync 0 і /setbalance -300', async () => {
      const a = mkCtx('/sync 0'); await handlers.commands.sync(a);
      const b = mkCtx('/setbalance -300'); await handlers.commands.setbalance(b);
      assert(!/Формат/.test(a.replies[0] + b.replies[0]));
    });
    await t('/debt -5 і 12abc відхиляються', async () => {
      const a = mkCtx('/debt -5 X'); await handlers.commands.debt(a);
      const b = mkCtx('/debt 12abc X'); await handlers.commands.debt(b);
      assert(/Формат/.test(a.replies[0]) && /Формат/.test(b.replies[0]));
    });
  });

  // ==========================================
  // 🛡️ B. БІЛИЙ СПИСОК І TELEGRAM WEBHOOK
  // ==========================================
  await suite('B) Whitelist та Telegram webhook', async (t) => {
    {
      const { handlers, handleUpdateCalls } = load({ ai: mkAi(() => ({})) });
      const route = handlers.post['/telegram/tok'];
      const r1 = res(); route({ body: { u: 1 }, get: () => undefined }, r1);
      const r2 = res(); route({ body: { u: 2 }, get: () => 't'.repeat(40) }, r2); await tick();
      const r3 = res(); route({ body: { u: 3 }, get: () => 'x'.repeat(40) }, r3);
      await t('без заголовка → 403', () => assert.strictEqual(r1.code, 403));
      await t('невірний секрет → 403', () => assert.strictEqual(r3.code, 403));
      await t('вірний секрет → передається в bot.handleUpdate', () => assert.strictEqual(handleUpdateCalls.length, 1));
      const gate = handlers.use[0]; let passed = false;
      await gate({ from: { id: 111 }, chat: { id: -100, type: 'group' }, message: { text: '/stats' } }, async () => { passed = true; });
      await t('власник у ГРУПІ не проходить', () => assert(!passed));
      await gate({ from: { id: 111 }, chat: { id: 111, type: 'private' }, message: { text: '/stats' } }, async () => { passed = true; });
      await t('власник у приваті проходить', () => assert(passed));
    }
    {
      const { handlers } = load({ ai: mkAi(() => ({})), env: { TELEGRAM_WEBHOOK_SECRET: '' } });
      const r = res(); handlers.post['/telegram/tok']({ body: {}, get: () => undefined }, r);
      await t('без TELEGRAM_WEBHOOK_SECRET усі апдейти Telegram → 403', () => assert.strictEqual(r.code, 403));
    }
  });

  // ==========================================
  // 🏦 C. MONOBANK: ВАЛІДАЦІЯ ТА ІДЕМПОТЕНТНІСТЬ
  // ==========================================
  await suite('C) Вебхук Monobank', async (t) => {
    {
      const { handlers, prisma } = load({ ai: mkAi(() => ({ type: 'expense', category: 'Продукти', workspace: 'Особисте' })) });
      const r = res(); await handlers.post[MONO](mono('a1', -25000, 'Сільпо'), r); await tick();
      await t('звичайна витрата: 200, запис, createdAt=час події банку', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'a1');
        assert.strictEqual(r.code, 200);
        assert.strictEqual(row.category, 'Продукти');
        assert.strictEqual(row.createdAt.getTime(), 1760000000000);
        assert.strictEqual(row.amount, 250);
      });
      const r2 = res(); await handlers.post[MONO](mono('a1', -25000, 'Сільпо'), r2);
      await t('дубль → 200, без другого запису', () => { assert.strictEqual(r2.code, 200); assert.strictEqual(prisma.transaction.rows.length, 1); });
      const usd = res(); await handlers.post[MONO](mono('a1-usd', -11300, 'USD-покупка', { currencyCode: 840, operationAmount: -270 }), usd); await tick();
      await t('USD-покупка: amount=-11300 записується як 113.00 грн незалежно від operationAmount', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'a1-usd');
        assert.strictEqual(usd.code, 200);
        assert.strictEqual(row.amount, 113);
      });
      const r3 = res(); await handlers.post[MONO]({ ...mono('a2', 1), params: { secret: 'bad' } }, r3);
      await t('невірний секрет → 403', () => assert.strictEqual(r3.code, 403));
      const r4 = res(); const b = mono('a3', -100); delete b.body.data.statementItem.time; await handlers.post[MONO](b, r4);
      await t('без поля time → 400 (операція не збережена)', () => assert.strictEqual(r4.code, 400));
      const r5 = res(); await handlers.post[MONO]({ ...mono('x'), body: { type: 'Ping' } }, r5);
      await t('інший type → 200', () => assert.strictEqual(r5.code, 200));
    }
    {
      const { handlers, prisma } = load({ ai: mkAi(() => ({ type: 'saving', category: 'Банка', workspace: 'Особисте' })) });
      const r = res(); await handlers.post[MONO](mono('b1', 50000, 'Переказ від Іри'), r); await tick();
      await t('зарахування НЕ може стати saving', () => assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'b1').type, 'income'));
    }
    {
      const { handlers, prisma } = load({ ai: mkAi(() => ({ type: 'saving', category: 'Банка', workspace: 'Проєкт' })) });
      const r = res(); await handlers.post[MONO](mono('b2', -100000, 'Поповнення Банки'), r); await tick();
      await t('saving + workspace «Проєкт» від AI → простір «Особисте»', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'b2');
        assert.strictEqual(row.type, 'saving');
        assert.strictEqual(row.workspace, 'Особисте');
      });
    }
    {
      const { handlers, prisma } = load({ ai: mkAi(() => new Error('DOWN')) });
      const r = res(); await handlers.post[MONO](mono('c1', -9900, 'Аптека'), r); await tick();
      await t('AI впав: запис «Загальне» збережений', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'c1');
        assert(row && row.category === 'Загальне');
      });
      const orig = prisma.transaction.create;
      prisma.transaction.create = async () => { throw new Error('db'); };
      const r2 = res(); await handlers.post[MONO](mono('c2', -100), r2);
      await t('збій БД → 500 (Monobank повторить)', () => assert.strictEqual(r2.code, 500));
      prisma.transaction.create = orig;
    }
    {
      const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => ({})) });
      const r = res(); await handlers.post[MONO](mono('d1', -100000, 'Зняття готівки', { commissionRate: 1000, mcc: 6011 }), r); await tick();
      const rows = prisma.transaction.rows;
      await t('зняття готівки: переказ 990 + комісія 10, один batchId', () => {
        assert.strictEqual(rows.length, 2);
        assert.strictEqual(rows[0].amount, 990);
        assert.strictEqual(rows[1].amount, 10);
        assert(rows[0].batchId && rows[0].batchId === rows[1].batchId);
      });
      await handlers.commands.undo(mkCtx('/undo'));
      await t('/undo скасовує обидва записи', () => assert.strictEqual(prisma.transaction.rows.filter(x => !x.is_deleted).length, 0));
      const usd = res(); await handlers.post[MONO](mono('d-usd', -11300, 'Зняття готівки', { currencyCode: 840, operationAmount: -270, commissionRate: 270, mcc: 6011 }), usd); await tick();
      await t('USD-зняття: сума після комісії записується як 110.30 грн', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'd-usd');
        assert.strictEqual(usd.code, 200);
        assert.strictEqual(row.amount, 110.3);
      });
      await t('USD-зняття: commissionRate=270 записується як 2.70 грн', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'd-usd_commission');
        assert.strictEqual(row.amount, 2.7);
      });
      const r2 = res(); await handlers.post[MONO](mono('d2', 50000, 'Повернення з банкомату', { mcc: 6011 }), r2); await tick();
      await t('ЗАРАХУВАННЯ з mcc 6011 не вважається зняттям', () => assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'd2').type, 'income'));
      const r3 = res(); await handlers.post[MONO](mono('d3', 50000, 'Переказ', { mcc: 4829 }), r3); await tick();
      await t('вхідний переказ mcc 4829 записується', () => assert(prisma.transaction.rows.some(x => x.monoId === 'd3')));
      const r4 = res(); await handlers.post[MONO](mono('d4', 50000, 'Депозит: поповнення'), r4); await tick();
      await t('зарахування «депозит» відкидається', () => assert(!prisma.transaction.rows.some(x => x.monoId === 'd4')));
    }
    {
      const { handlers, prisma } = load({ ai: mkAi(() => ({})) });
      const rs = [res(), res(), res()];
      await Promise.all(rs.map(r => handlers.post[MONO](mono('e1', -500, 'Кава'), r))); await tick();
      await t('3 одночасні однакові вебхуки → 1 запис, усі 200', () => {
        assert.strictEqual(prisma.transaction.rows.filter(x => x.monoId === 'e1').length, 1);
        assert(rs.every(r => r.code === 200), rs.map(r => r.code).join());
      });
    }
  });

  // ==========================================
  // 💬 D. РОЗБІР ТЕКСТУ Й БЕЗПЕЧНЕ СТВОРЕННЯ ОПЕРАЦІЙ
  // ==========================================
  await suite('D) Текстовий ввід', async (t) => {
    {
      const { handlers, prisma, mkCtx } = load({ ai: intent({ isTransaction: true, intent: 'TRANSACTION', transactions: [{ amount: 'abc', type: 'expense', category: 'Кава' }] }) });
      await handlers.on.text(mkCtx('кава'));
      await t('сума-сміття → нічого не записано', () => assert.strictEqual(prisma.transaction.rows.length, 0));
    }
    {
      const { handlers, prisma, mkCtx } = load({ ai: intent({ isTransaction: true, intent: 'TRANSACTION', transactions: [{ amount: 100, type: 'expense', category: 'Кава' }, { amount: -5, type: 'expense' }] }) });
      await handlers.on.text(mkCtx('дві'));
      await t('пакет з поганою операцією → не записується цілком', () => assert.strictEqual(prisma.transaction.rows.length, 0));
    }
    {
      const { handlers, prisma, mkCtx } = load({ ai: intent({ isTransaction: true, intent: 'TRANSACTION', transactions: [{ amount: 1000, type: 'transfer', source: 'card', category: 'Зняття', workspace: 'Особисте' }] }) });
      await handlers.on.text(mkCtx('зняв 1000'));
      await t('transfer без toSource не стає ВИТРАТОЮ', () => {
        const r = prisma.transaction.rows[0];
        assert(!r || r.type !== 'expense', 'записано як ' + (r && r.type));
      });
    }
    {
      const { handlers, prisma, mkCtx } = load({ ai: intent({ isTransaction: true, intent: 'TRANSACTION', transactions: [{ amount: 200, type: 'pay_debt', source: 'card', category: 'Борг', workspace: 'Проєкт' }] }) });
      await handlers.on.text(mkCtx('віддав борг 200'));
      const draft = prisma.pendingDraft.rows[0];
      const draftAct = handlers.actions.find(([re]) => String(re).includes('draft_'))[1];
      await draftAct(mkCtx('', { match: [null, 'ok', draft.id], callbackQuery: { message: { message_id: 99 } } }));
      await t('pay_debt з workspace «Проєкт» → «Особисте» через PendingDraft', () => assert.strictEqual(prisma.transaction.rows[0].workspace, 'Особисте'));
    }
    {
      const { handlers, prisma, mkCtx } = load({ ai: intent({ isTransaction: true, intent: 'TRANSACTION', transactions: [{ amount: 10, type: 'bogus', category: 'X' }] }) });
      await handlers.on.text(mkCtx('щось'));
      await t('невідомий тип не перетворюється мовчки на витрату', () => assert(!prisma.transaction.rows[0] || prisma.transaction.rows[0].type !== 'expense'));
    }
    {
      const { handlers, mkCtx } = load({ ai: intent({ intent: 'SYNC', amount: '358,36' }) });
      const c = mkCtx('на карті 358,36'); await handlers.on.text(c);
      await t('SYNC від AI з рядком «358,36»', () => assert(!/Не вдалося перевірити/.test(c.replies[0] || ''), c.replies[0]));
    }
  });

  // ==========================================
  // ✏️ E. УТОЧНЕННЯ ТА РЕДАГУВАННЯ ОПЕРАЦІЙ
  // ==========================================
  await suite('E) Режим «Уточнити»', async (t) => {
    let reply = {};
    const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => reply) });
    await prisma.transaction.create({ data: { type: 'expense', amount: 100, source: 'cash', category: 'Їжа', description: 'обід' } });
    await prisma.transaction.create({ data: { type: 'transfer', amount: 1000, source: 'card', toSource: 'cash', category: 'Зняття готівки' } });
    await prisma.transaction.create({ data: { type: 'income', amount: 500, category: 'Зарплата', workspace: 'Проєкт' } });
    const editAct = handlers.actions.find(([re]) => String(re).includes('edit_'))[1];
    const edit = async (id, text) => {
      const c = mkCtx('', { match: [null, String(id)], answerCbQuery: async () => {} });
      await editAct(c);
      await handlers.on.text(mkCtx(text));
    };
    reply = { type: 'expense', category: 'Кафе', workspace: 'Особисте' };
    await edit(1, 'кафе');
    await t('edit витрати з готівки: source лишається «cash»', () => assert.strictEqual(prisma.transaction.rows[0].source, 'cash'));
    reply = { category: 'Знято' };
    await edit(2, 'зняття');
    await t('edit переказу: toSource НЕ затирається', () => assert.strictEqual(prisma.transaction.rows[1].toSource, 'cash'));
    reply = {};
    await edit(3, 'щось');
    await t('edit: порожня відповідь AI не затирає категорію і простір', () => {
      const r = prisma.transaction.rows[2];
      assert.strictEqual(r.category, 'Зарплата');
      assert.strictEqual(r.workspace, 'Проєкт');
    });
    reply = { type: 'expense', category: 'Х', workspace: 'Особисте' };
    await edit(2, 'це кава');
    await t('edit: переказ не можна перетворити на витрату', () => assert.strictEqual(prisma.transaction.rows[1].type, 'transfer'));
  });

  // ==========================================
  // 📊 F. СТАТИСТИКА, ЗБЕРЕЖЕННЯ ТА ТОЧНІСТЬ DECIMAL
  // ==========================================
  await suite('F) Статистика / /setsavings / Decimal', async (t) => {
    const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => ({})) });
    await handlers.commands.setsavings(mkCtx('/setsavings 5000'));
    await handlers.commands.withdraw(mkCtx('/withdraw 500'));
    await handlers.commands.setsavings(mkCtx('/setsavings 5000'));
    const { getStatsData } = require('./stats-engine');
    await t('/setsavings після /withdraw → 5000', async () => assert.strictEqual((await getStatsData()).pSaving, 5000));

    const dec = (n) => ({ toString: () => String(n), valueOf: () => n, [Symbol.toPrimitive]: () => n });
    prisma.transaction.rows.length = 0;
    await prisma.transaction.create({ data: { type: 'init_balance', amount: dec(1000.1) } });
    await prisma.transaction.create({ data: { type: 'expense', amount: dec(0.1) } });
    await prisma.transaction.create({ data: { type: 'expense', amount: dec(0.2) } });
    await t('getStatsData без дрейфу копійок (1000.1 − 0.1 − 0.2 = 999.8)', async () => assert.strictEqual((await getStatsData()).cardBalance, 999.8));

    prisma.transaction.rows.length = 0;
    await prisma.transaction.create({ data: { type: 'owe_me', amount: 300 } });
    await prisma.transaction.create({ data: { type: 'i_owe', amount: 100 } });
    await prisma.transaction.create({ data: { type: 'init_balance', amount: 1000 } });
    const s = await getStatsData();
    await t('чистий капітал = картка(700) + мені винні(300) − я винен(100) = 900', () => assert.strictEqual(s.totalCapital, 900));
  });

  // ==========================================
  // 💚 G. ПЕРЕВІРКА ДОСТУПНОСТІ СЕРВЕРА
  // ==========================================
  await suite('G) /ping', async (t) => {
    const { handlers } = load({ ai: mkAi(() => ({})) });
    const r = res(); await handlers.get['/ping']({}, r);
    await t('/ping 200 коли БД жива і вебхук готовий', () => assert.strictEqual(r.code, 200));
  });

  // ==========================================
  // 🚀 H. ЯДРО v5: БАНКИ, NOVAPAY, REFUND, ENUM, REPLY-TO-FIX ТА ПІСОЧНИЦЯ
  // ==========================================
  await suite('H) Ядро v5 (Банки, NovaPay, Reply-to-Fix)', async (t) => {
    // H1. Ізоляція Чорної картки, власна Банка vs чужа Банка (донат)
    {
      let aiCalls = 0;
      const { handlers, prisma } = load({
        ai: mkAi(() => { aiCalls++; return { type: 'expense', category: 'Подарунки', workspace: 'Особисте' }; }),
        env: { MONO_CARD_ACCOUNT_ID: 'black-acc', OWN_JAR_NAMES: 'Подушка безпеки' }
      });
      const { getStatsData } = require('./stats-engine');
      const mkAcc = (acc, id, amount, desc) => {
        const req = mono(id, amount, desc);
        req.body.data.account = acc;
        return req;
      };

      const rJar = res(); await handlers.post[MONO](mkAcc('jar-acc', 'h-jar-dup', 100000, 'З Чорної картки'), rJar); await tick();
      await t('вебхук із рахунку Банки ігнорується → 0 дублів', () => {
        assert.strictEqual(rJar.code, 200);
        assert.strictEqual(prisma.transaction.rows.length, 0);
      });

      await handlers.post[MONO](mkAcc('black-acc', 'h-jar-in', -100000, 'Поповнення «Подушка безпеки»'), res()); await tick();
      await handlers.post[MONO](mkAcc('black-acc', 'h-jar-out', 40000, 'Часткове зняття банки «Подушка безпеки»'), res()); await tick();
      const sJar = await getStatsData();
      await t('своя Банка: поповнення → saving, зняття → withdraw_saving (без AI)', () => {
        assert.strictEqual(sJar.pSaving, 600);
        assert.strictEqual(sJar.pExpense, 0);
        assert.strictEqual(sJar.pIncome, 0);
        assert.strictEqual(aiCalls, 0);
      });

      await handlers.post[MONO](mkAcc('black-acc', 'h-donate', -30000, 'Поповнення банки «На дрони ЗСУ»'), res()); await tick();
      await t('чужа Банка (донат) НЕ стає saving, а йде у витрати', () => {
        const row = prisma.transaction.rows.find(x => x.monoId === 'h-donate');
        assert.strictEqual(row.type, 'expense');
        assert.strictEqual(aiCalls, 1);
      });
    }

    // H2. Вхідний «Від: Prystupa Vadym» (3 кнопки)
    {
      let aiCalls = 0;
      const { handlers, prisma, mkCtx } = load({
        ai: mkAi(() => { aiCalls++; return {}; }),
        env: { SELF_TRANSFER_PATTERNS: 'prystupa vadym' }
      });
      const { getStatsData } = require('./stats-engine');
      const selfAct = handlers.actions.find(([re]) => String(re).includes('self_tx_'))[1];

      await handlers.post[MONO](mono('h-self-1', 500000, 'Від: Prystupa Vadym'), res()); await tick();
      const tx1 = prisma.transaction.rows.find(x => x.monoId === 'h-self-1');
      await selfAct(mkCtx('', { match: [null, 'income', String(tx1.id)] }));
      await t('Від: Prystupa Vadym → кнопка «ЗП» дає income без зміни готівки', async () => {
        const s = await getStatsData();
        assert.strictEqual(aiCalls, 0);
        assert.strictEqual(s.pIncome, 5000);
        assert.strictEqual(s.cashBalance, 0);
      });

      await handlers.post[MONO](mono('h-self-2', 100000, 'Від: Prystupa Vadym'), res()); await tick();
      const tx2 = prisma.transaction.rows.find(x => x.monoId === 'h-self-2');
      await selfAct(mkCtx('', { match: [null, 'cash', String(tx2.id)] }));
      await t('Від: Prystupa Vadym → кнопка «Своя готівка» дає transfer cash→card', () => {
        const updated = prisma.transaction.rows.find(x => x.id === tx2.id);
        assert.strictEqual(updated.type, 'transfer');
        assert.strictEqual(updated.source, 'cash');
        assert.strictEqual(updated.toSource, 'card');
      });

      await handlers.post[MONO](mono('h-self-3', 171000, 'Від: Prystupa Vadym'), res()); await tick();
      const tx3 = prisma.transaction.rows.find(x => x.monoId === 'h-self-3');
      await selfAct(mkCtx('', { match: [null, 'refund', String(tx3.id)] }));
      await t('Від: Prystupa Vadym → кнопка «Повернення» дає refund (дохід = 0)', async () => {
        const updated = prisma.transaction.rows.find(x => x.id === tx3.id);
        assert.strictEqual(updated.type, 'refund');
        assert.strictEqual((await getStatsData()).pIncome, 5000);
      });
    }

    // H3. Скасування, поріг Нової пошти, маска картки, NovaPay out, Fast-Path без AI
    {
      let aiCalls = 0;
      const { handlers, prisma, sent } = load({
        ai: mkAi(() => { aiCalls++; return { type: 'expense', category: 'Алкоголь', workspace: 'Особисте' }; }),
        env: { NOVAPAY_OUT_PATTERNS: '517547******1703' }
      });
      await handlers.post[MONO](mono('h-cancel', 4355, 'Скасування. Google'), res()); await tick();
      await t('Скасування. Google → авто refund у Підписки та зв\'язок', () => {
        const r = prisma.transaction.rows.find(x => x.monoId === 'h-cancel');
        assert.strictEqual(r.type, 'refund');
        assert.strictEqual(r.category, 'Підписки та зв\'язок');
      });

      await handlers.post[MONO](mono('h-np-small', -9000, 'Нова пошта'), res()); await tick();
      await handlers.post[MONO](mono('h-np-cod', -177778, 'Нова пошта'), res()); await tick();
      await t('Нова пошта: 90 грн → доставка, 1777.78 грн → Інше + підказка наложки', () => {
        assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'h-np-small').category, 'Пошта та доставка');
        assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'h-np-cod').category, 'Інше');
        assert(sent.some(m => String(m[1] || '').includes('наложку')));
      });

      await handlers.post[MONO](mono('h-mask', -35000, '516874******8799'), res()); await tick();
      await handlers.post[MONO](mono('h-np-out', -200000, '517547******1703', { commissionRate: 1000 }), res()); await tick();
      await handlers.post[MONO](mono('h-atb', -12460, 'АТБ'), res()); await tick();
      await t('сліпа маска, NovaPay out (зі сплітом комісії) та АТБ Fast-Path працюють без AI', () => {
        assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'h-mask').category, 'Інше');
        const npOut = prisma.transaction.rows.find(x => x.monoId === 'h-np-out');
        const npComm = prisma.transaction.rows.find(x => x.monoId === 'h-np-out_commission');
        assert.strictEqual(npOut.type, 'transfer');
        assert.strictEqual(npOut.amount, 1990);
        assert.strictEqual(npComm.amount, 10);
        assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'h-atb').category, 'Продукти');
        assert.strictEqual(aiCalls, 0);
      });

      await handlers.post[MONO](mono('h-alc', -5000, 'Якийсь невідомий магазин'), res()); await tick();
      await t('Enum-захист: «Алкоголь» від AI блокується → Інше', () => {
        assert.strictEqual(prisma.transaction.rows.find(x => x.monoId === 'h-alc').category, 'Інше');
      });
    }

    // H4. Математика сплітів (refund), міжмісячного повернення, боргів та /sync_cash
    {
      const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => ({})) });
      const { getStatsData } = require('./stats-engine');
      const { getMonthlyAnalyticsData } = require('./monthly-analytics');

      await prisma.transaction.create({ data: { type: 'expense', amount: 400, source: 'card', category: 'Кафе та ресторани' } });
      await prisma.transaction.create({ data: { type: 'refund', amount: 200, source: 'cash', category: 'Кафе та ресторани' } });
      await t('піца -400 (card) + refund +200 (cash) → чиста витрата 200, дохід 0, кеш +200', async () => {
        const s = await getStatsData();
        assert.strictEqual(s.pExpense, 200);
        assert.strictEqual(s.pIncome, 0);
        assert.strictEqual(s.cardBalance, -400);
        assert.strictEqual(s.cashBalance, 200);
      });

      prisma.transaction.rows.length = 0;
      await prisma.transaction.create({ data: { type: 'refund', amount: 2500, source: 'card', category: 'Одяг та взуття' } });
      await t('міжмісячний refund 2500 → категорія не в мінусі, priorMonthRefunds = 2500', async () => {
        const m = await getMonthlyAnalyticsData();
        assert.strictEqual(m.metrics.expense, 0);
        assert.strictEqual(m.metrics.priorMonthRefunds, 2500);
        assert.strictEqual(m.topCategories.length, 0);
      });

      prisma.transaction.rows.length = 0;
      await prisma.transaction.create({ data: { type: 'take_debt', amount: 2000, source: 'cash', category: 'Борг' } });
      await prisma.transaction.create({ data: { type: 'owe_me', amount: 300, source: 'cash', category: 'Борг' } });
      await prisma.transaction.create({ data: { type: 'pay_debt', amount: 500, source: 'cash', category: 'Борг' } });
      await prisma.transaction.create({ data: { type: 'get_debt', amount: 300, source: 'cash', category: 'Борг' } });
      await t('готівкові борги та take_debt змінюють cashBalance, не чіпаючи cardBalance', async () => {
        const s = await getStatsData();
        assert.strictEqual(s.cardBalance, 0);
        assert.strictEqual(s.cashBalance, 1500);
        assert.strictEqual(s.currentIOwe, 1500);
        assert.strictEqual(s.currentOweMe, 0);
        assert.strictEqual(s.totalCapital, 0);
      });

      await handlers.commands.sync_cash(mkCtx('/sync_cash 1000'));
      await t('/sync_cash 1000 вирівнює готівку без впливу на картку', async () => {
        const s = await getStatsData();
        assert.strictEqual(s.cashBalance, 1000);
        assert.strictEqual(s.cardBalance, 0);
        assert.strictEqual(s.pExpense, 500);
      });
    }

    // H5. Reply-to-Fix, Diff-Preview, розумний /undo та Скасувати
    {
      let aiReply = {};
      const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => aiReply) });
      const { getStatsData } = require('./stats-engine');
      const draftAct = handlers.actions.find(([re]) => String(re).includes('draft_'))[1];

      const now = Date.now();
      const origTx = await prisma.transaction.create({
        data: { monoId: 'h-parcel', type: 'expense', amount: 400, source: 'card', category: 'Інше', description: '516874******8799', telegramMessageId: 500, createdAt: new Date(now - 60000) }
      });
      await prisma.transaction.create({
        data: { monoId: 'h-newer', type: 'expense', amount: 50, source: 'card', category: 'Продукти', description: 'Вода', createdAt: new Date(now - 10000) }
      });

      aiReply = {
        explanation: 'Тестова помилка суми',
        actions: [{ op: 'update', type: 'transfer', amount: 300, source: 'card', toSource: 'cash', category: 'Переказ', description: 'Посилка' }]
      };
      const c1 = mkCtx('мамина посилка', { message: { text: 'мамина посилка', reply_to_message: { message_id: 500 } } });
      await handlers.on.text(c1);
      const draft = prisma.pendingDraft.rows[0];
      await t('Reply-to-Fix створює чернетку без зміни БД і показує ⚠️ при розбіжності по картці', () => {
        assert(draft && draft.status === 'PENDING');
        assert.strictEqual(prisma.transaction.rows[0].type, 'expense');
        assert(/Перевір суму по картці/.test(c1.replies[0] || ''));
      });

      aiReply = {
        explanation: 'Транзит 400 + решта 100 кешем',
        actions: [
          { op: 'update', type: 'transfer', amount: 400, source: 'card', toSource: 'cash', category: 'Переказ', description: 'Мамина посилка' },
          { op: 'create', type: 'income', amount: 100, source: 'cash', toSource: null, category: 'Інше', description: 'Решта від мами' }
        ]
      };
      const c2 = mkCtx('виправ на 400 і 100 кешем', { message: { text: 'виправ на 400 і 100 кешем', reply_to_message: { message_id: draft.previewMessageId } } });
      await handlers.on.text(c2);
      await draftAct(mkCtx('', { match: [null, 'ok', draft.id], callbackQuery: { message: { message_id: 777 } } }));
      await t('мамина посилка через Reply→Preview→✅: витрата=50, дохід=100, кеш=+500', async () => {
        const s = await getStatsData();
        assert.strictEqual(s.pExpense, 50);
        assert.strictEqual(s.pIncome, 100);
        assert.strictEqual(s.cardBalance, -450);
        assert.strictEqual(s.cashBalance, 500);
      });

      await handlers.commands.undo(mkCtx('/undo'));
      await t('розумний /undo відновлює оригінал Monobank і видаляє додані записи пакета', () => {
        const restored = prisma.transaction.rows.find(x => x.id === origTx.id);
        const created = prisma.transaction.rows.find(x => x.description === 'Решта від мами');
        const newer = prisma.transaction.rows.find(x => x.monoId === 'h-newer');
        assert.strictEqual(restored.type, 'expense');
        assert.strictEqual(restored.amount, 400);
        assert.strictEqual(restored.is_deleted, false);
        assert.strictEqual(created.is_deleted, true);
        assert.strictEqual(newer.is_deleted, false);
      });

      const cCancel = mkCtx('розбий чек', { message: { text: 'розбий чек', reply_to_message: { message_id: 500 } } });
      await handlers.on.text(cCancel);
      const draft2 = prisma.pendingDraft.rows[prisma.pendingDraft.rows.length - 1];
      await draftAct(mkCtx('', { match: [null, 'no', draft2.id] }));
      await t('кнопка ❌ Скасувати переводить чернетку в CANCELLED і не чіпає БД', () => {
        assert.strictEqual(prisma.pendingDraft.rows.find(d => d.id === draft2.id).status, 'CANCELLED');
        assert.strictEqual(prisma.transaction.rows.find(x => x.id === origTx.id).type, 'expense');
      });
    }

    // H6. Ізольована пісочниця (is_test: true)
    {
      const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => ({})) });
      const { getStatsData } = require('./stats-engine');
      await prisma.transaction.create({ data: { type: 'expense', amount: 100, category: 'Продукти', description: 'Реальна' } });

      await handlers.post[MONO](mono('test_plain_1', -15000, 'АТБ'), res()); await tick();
      assert.strictEqual(prisma.transaction.rows.filter(x => x.is_test).length, 0);

      const testReq = { ...mono('test_sb_1', -15000, 'АТБ'), get: (h) => (h.toLowerCase() === 'x-test-mode' ? 'true' : undefined) };
      await handlers.post[MONO](testReq, res()); await tick();
      const cStats = mkCtx('/test_stats');
      await handlers.commands.test_stats(cStats);
      await t('пісочниця is_test: true ізольована від реальної статистики й видна в /test_stats', async () => {
        assert.strictEqual((await getStatsData()).pExpense, 100);
        assert(/150\.00/.test(cStats.replies[0] || ''));
      });

      await handlers.commands.test_clean(mkCtx('/test_clean'));
      await t('/test_clean видаляє тільки тестові записи, реальна база ціла', () => {
        assert.strictEqual(prisma.transaction.rows.filter(x => x.is_test).length, 0);
        assert.strictEqual(prisma.transaction.rows.filter(x => !x.is_test).length, 1);
      });
    }
  });

  // ==========================================
  // 📊 I. ДЕННИЙ ДАШБОРД, /stats ТА МІСЯЧНИЙ CFO-ЗВІТ
  // ==========================================
  await suite('I) Денний дашборд і місячний CFO-звіт', async (t) => {
    // I1–I3: /stats без проєктів + /test_report (тихий день та велика покупка ≥10% картки)
    {
      const { handlers, prisma, mkCtx } = load({ ai: mkAi(() => ({})) });

      await prisma.transaction.create({ data: { type: 'init_balance', amount: 5000 } });
      const cStats = mkCtx('/stats');
      await handlers.commands.stats(cStats);
      await t('/stats приховує «Проєкти та фриланс» і показує чистий капітал', () => {
        const msg = cStats.replies[0] || '';
        assert(!/ПРОЄКТИ ТА ФРИЛАНС/.test(msg));
        assert(/5000\.00/.test(msg));
      });

      const cQuiet = mkCtx('/test_report');
      await handlers.commands.test_report(cQuiet);
      await t('/test_report у тихий день: чиста телеметрія без AI-води та прогнозів', () => {
        const msg = cQuiet.replies[0] || '';
        assert(/Операцій не було/.test(msg));
        assert(/Топ-категорія:/.test(msg));
        assert(!/AI-Аналітик|прогноз/i.test(msg));
      });

      await prisma.transaction.create({ data: { type: 'init_balance', amount: 10000, is_test: true } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 2500, source: 'card', category: 'Одяг та взуття', description: 'Куртка', is_test: true } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 150, source: 'card', category: 'Продукти', description: 'Вода', is_test: true } });
      const cActive = mkCtx('/test_report');
      await handlers.commands.test_report(cActive);
      await t('/test_report позначає −25% залишку картки лише для великої покупки (≥10%)', () => {
        const msg = cActive.replies[0] || '';
        assert(/Одяг та взуття: <code>2 500\.00<\/code> грн <i>\(−25% залишку картки\)<\/i>/.test(msg), msg);
        assert(/Продукти: <code>150\.00<\/code> грн(?! <i>\(−)/.test(msg), msg);
        assert(/Топ-категорія: <b>Одяг та взуття<\/b>/.test(msg), msg);
      });
    }

    // I4: Місячний CFO — здоровий місяць (10/10, реальні факти БД, Фокус заблоковано)
    {
      const { handlers, prisma, sent, mkCtx } = load({
        ai: mkAi(() => ({ verdict: 'Сильний місяць без перекосів.', focus: 'AI спробував нав’язати фокус' }))
      });
      const { getMonthlyAnalyticsData } = require('./monthly-analytics');

      await prisma.transaction.create({ data: { type: 'income', amount: 25000, category: 'Зарплата' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 6000, category: 'Продукти', description: 'Закуп' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 2000, category: 'Транспорт', description: 'Пальне 1' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 2000, category: 'Транспорт', description: 'Пальне 2' } });
      await prisma.transaction.create({ data: { type: 'saving', amount: 5000, category: 'Збереження' } });

      const analytics = await getMonthlyAnalyticsData();
      await handlers.commands.monthly(mkCtx('/monthly'));
      const reportMsg = sent[sent.length - 1]?.[1] || '';

      await t('місячний CFO (сильний місяць): 10/10, факти з БД і прихований блок Фокус', () => {
        assert.strictEqual(analytics.rating, 10);
        assert.strictEqual(analytics.focusIssue, null);
        assert.strictEqual(analytics.facts.largestExpense.amount, 6000);
        assert.strictEqual(analytics.facts.mostFrequentCategory.category, 'Транспорт');
        assert.strictEqual(analytics.facts.mostFrequentCategory.count, 2);
        assert(/Оцінка: <b>10\/10<\/b>/.test(reportMsg));
        assert(/Сильний місяць без перекосів\./.test(reportMsg));
        assert(!/⚠️ <b>Фокус:<\/b>/.test(reportMsg));
      });
    }

    // I5: Місячний CFO — «в нуль» (3/10 + NEAR_ZERO) і дефіцит (1/10 + DEFICIT) + старт без доходу (null)
    {
      const { handlers, prisma, sent, mkCtx } = load({
        ai: mkAi(() => ({ verdict: 'Місяць закрито в нуль.', focus: 'Критичне навантаження на бюджет.' }))
      });
      const { getMonthlyAnalyticsData } = require('./monthly-analytics');

      await prisma.transaction.create({ data: { type: 'income', amount: 15000, category: 'Зарплата' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 10000, category: 'Продукти' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 5000, category: 'Кафе та ресторани' } });

      const nearZero = await getMonthlyAnalyticsData();
      await handlers.commands.monthly(mkCtx('/monthly'));
      const msg = sent[sent.length - 1]?.[1] || '';

      await t('місячний CFO («в нуль»): оцінка 3/10, тригер NEAR_ZERO і виведений Фокус', () => {
        assert.strictEqual(nearZero.rating, 3);
        assert.strictEqual(nearZero.focusIssue?.code, 'NEAR_ZERO');
        assert(/Оцінка: <b>3\/10<\/b>/.test(msg));
        assert(/⚠️ <b>Фокус:<\/b>/.test(msg));
        assert(/Критичне навантаження на бюджет\./.test(msg));
      });

      await prisma.transaction.create({ data: { type: 'expense', amount: 3000, category: 'Розваги' } });
      await prisma.transaction.create({ data: { type: 'withdraw_saving', amount: 1000, category: 'Зняття зі збережень' } });
      const deficit = await getMonthlyAnalyticsData();

      prisma.transaction.rows.length = 0;
      await prisma.transaction.create({ data: { type: 'expense', amount: 500, category: 'Продукти' } });
      const noIncome = await getMonthlyAnalyticsData();

      prisma.transaction.rows.length = 0;
      await prisma.transaction.create({ data: { type: 'income', amount: 25000, category: 'Зарплата' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 2000, category: 'Кафе та ресторани' } });
      await prisma.transaction.create({ data: { type: 'expense', amount: 2000, category: 'Продукти' } });
      const spike = await getMonthlyAnalyticsData();

      await t('місячний CFO: дефіцит=1/10, 0 доходів=null, перекіс небазової кат.=CATEGORY_SPIKE', () => {
        assert.strictEqual(deficit.rating, 1);
        assert.strictEqual(deficit.focusIssue?.code, 'DEFICIT');
        assert.strictEqual(noIncome.rating, null);
        assert.strictEqual(spike.rating, 8);
        assert.strictEqual(spike.focusIssue?.code, 'CATEGORY_SPIKE');
      });
    }
  });

  // ==========================================
  // 🧾 ПІДСУМОК ПРОГОНУ ТА ДЕТАЛІ ТІЛЬКИ ПРОВАЛІВ
  // ==========================================
  const totalMs = Date.now() - runStart;
  const totalTests = totalPass + totalFail;
  const divider = `${C.dim}${'━'.repeat(64)}${C.reset}`;

  origConsole.log(`\n${divider}`);

  if (failedDetails.length > 0) {
    origConsole.log(`${C.red}${C.bold}❌ ПРОВАЛЕНІ ТЕСТИ (${failedDetails.length}):${C.reset}\n`);
    failedDetails.forEach((f, idx) => {
      origConsole.log(`  ${C.bold}${idx + 1}. [${f.suite}] ${f.name}${C.reset}`);
      origConsole.log(`     ${C.red}Причина:${C.reset}  ${f.reason}`);
      if (f.hasDiff) {
        origConsole.log(`     ${C.dim}Очікув.:${C.reset}  ${util.inspect(f.expected)}`);
        origConsole.log(`     ${C.dim}Отримано:${C.reset} ${util.inspect(f.actual)}`);
      }
      if (f.where) {
        origConsole.log(`     ${C.dim}Де:${C.reset}       ${f.where}`);
      }
      if (f.logs.length > 0) {
        origConsole.log(`     ${C.yellow}Логи:${C.reset}     ${f.logs[0]}`);
        f.logs.slice(1).forEach(l => origConsole.log(`               ${C.dim}${l}${C.reset}`));
      }
      origConsole.log('');
    });
    origConsole.log(divider);
    origConsole.log(`${C.red}${C.bold}❌ FAILED:${C.reset} ${totalPass} пройшло, ${totalFail} впало (${totalTests} всього) ${C.dim}за ${totalMs}ms${C.reset}\n`);
    process.exit(1);
  }

  origConsole.log(`${C.green}${C.bold}✅ ALL PASSED:${C.reset} ${totalPass}/${totalTests} тестів (${suiteResults.length} блоків) ${C.dim}за ${totalMs}ms${C.reset}\n`);
  process.exit(0);
})();