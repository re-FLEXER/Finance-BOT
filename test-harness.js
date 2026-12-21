const crypto = require('crypto');
const Module = require('module');
const path = require('path');

// ==========================================
// 🧮 МІНІМАЛЬНИЙ DECIMAL ДЛЯ ІЗОЛЬОВАНОГО ТЕСТОВОГО СЕРЕДОВИЩА
// ==========================================
class Decimal {
    constructor(v) { this.v = Number(v); }
    div(x) { return new Decimal(this.v / Number(x.v ?? x)); }
    mul(x) { return new Decimal(Math.round(this.v * Number(x.v ?? x) * 1e8) / 1e8); }
    toDecimalPlaces(dp) { return new Decimal(Math.round(this.v * 10 ** dp) / 10 ** dp); }
    isInteger() { return Number.isInteger(Math.round(this.v * 1e6) / 1e6); }
    abs() { return new Decimal(Math.abs(this.v)); }
    greaterThan(x) { return this.v > Number(x); }
    toNumber() { return this.v; }
}
Decimal.ROUND_HALF_UP = 4;

// ==========================================
// 🗄️ MOCK БАЗИ ДАНИХ І ТРАНЗАКЦІЙ PRISMA
// ==========================================
function makeDb() {
    const rows = [];
    const draftRows = [];
    let seq = 1;

    const match = (r, w = {}) => Object.entries(w).every(([k, v]) => {
        if (k === 'OR') return v.some(c => match(r, c));
        if (v && typeof v === 'object' && !(v instanceof Date)) {
            if (Array.isArray(v.in)) return v.in.includes(r[k]);
            if (v.gte !== undefined && r[k] < v.gte) return false;
            if (v.lte !== undefined && r[k] > v.lte) return false;
            return true;
        }
        return r[k] === v;
    });

    const sortBy = (sourceArr, filtered, orderBy) => {
        if (!orderBy) return filtered;
        const [field, dir] = Object.entries(orderBy)[0];
        const mul = dir === 'desc' ? -1 : 1;
        return [...filtered].sort((a, b) => {
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            if (av !== bv) return av > bv ? mul : -mul;
            return (sourceArr.indexOf(a) - sourceArr.indexOf(b)) * mul;
        });
    };

    const t = {
        rows,
        create: async ({ data }) => {
            if (data.monoId && rows.some(r => r.monoId === data.monoId)) { const e = new Error('dup'); e.code = 'P2002'; throw e; }
            if (data.amount !== undefined && !Number.isFinite(Number(data.amount))) throw new Error('bad amount');
            const row = {
                id: seq++,
                source: 'card',
                toSource: null,
                is_deleted: false,
                batchId: null,
                monoId: null,
                description: null,
                telegramMessageId: null,
                is_test: false,
                createdAt: new Date(),
                workspace: 'Особисте',
                ...data
            };
            rows.push(row); return { ...row };
        },
        findMany: async ({ where, orderBy } = {}) => sortBy(rows, rows.filter(r => match(r, where)), orderBy).map(r => ({ ...r })),
        findFirst: async ({ where, orderBy } = {}) => {
            const filtered = rows.filter(r => match(r, where));
            if (filtered.length === 0) return null;
            const target = orderBy ? sortBy(rows, filtered, orderBy)[0] : filtered[filtered.length - 1];
            return target ? { ...target } : null;
        },
        findUnique: async ({ where }) => { const r = rows.find(r => Object.entries(where).every(([k, v]) => r[k] === v)); return r ? { ...r } : null; },
        update: async ({ where, data }) => { const r = rows.find(r => r.id === where.id); Object.entries(data).forEach(([k, v]) => { if (v !== undefined) r[k] = v; }); return { ...r }; },
        updateMany: async ({ where, data }) => { const matched = rows.filter(r => match(r, where)); matched.forEach(r => Object.assign(r, data)); return { count: matched.length }; },
        deleteMany: async ({ where } = {}) => {
            let count = 0;
            for (let i = rows.length - 1; i >= 0; i--) {
                if (match(rows[i], where)) { rows.splice(i, 1); count++; }
            }
            return { count };
        },
        aggregate: async ({ where } = {}) => {
            const matched = rows.filter(r => match(r, where));
            const sumCents = matched.reduce((acc, r) => acc + Math.round(Number(r.amount || 0) * 100), 0);
            return { _sum: { amount: matched.length ? sumCents / 100 : null } };
        },
        groupBy: async ({ by, where } = {}) => {
            const field = by[0];
            const groups = new Map();
            rows.filter(r => match(r, where)).forEach(r => {
                const key = r[field];
                groups.set(key, (groups.get(key) || 0) + Math.round(Number(r.amount || 0) * 100));
            });
            return [...groups.entries()].map(([k, cents]) => ({ [field]: k, _sum: { amount: cents / 100 } }));
        },
    };

    const pendingDraft = {
        rows: draftRows,
        create: async ({ data }) => {
            const row = {
                id: crypto.randomUUID(),
                previewMessageId: null,
                originalTxId: null,
                previousState: null,
                proposedActions: [],
                status: 'PENDING',
                is_test: false,
                createdAt: new Date(),
                ...data
            };
            draftRows.push(row); return { ...row };
        },
        findMany: async ({ where, orderBy } = {}) => sortBy(draftRows, draftRows.filter(r => match(r, where)), orderBy).map(r => ({ ...r })),
        findFirst: async ({ where, orderBy } = {}) => {
            const filtered = draftRows.filter(r => match(r, where));
            if (filtered.length === 0) return null;
            const target = orderBy ? sortBy(draftRows, filtered, orderBy)[0] : filtered[filtered.length - 1];
            return target ? { ...target } : null;
        },
        findUnique: async ({ where }) => { const r = draftRows.find(r => Object.entries(where).every(([k, v]) => r[k] === v)); return r ? { ...r } : null; },
        update: async ({ where, data }) => { const r = draftRows.find(r => r.id === where.id); Object.entries(data).forEach(([k, v]) => { if (v !== undefined) r[k] = v; }); return { ...r }; },
        updateMany: async ({ where, data }) => { const matched = draftRows.filter(r => match(r, where)); matched.forEach(r => Object.assign(r, data)); return { count: matched.length }; },
        deleteMany: async ({ where } = {}) => {
            let count = 0;
            for (let i = draftRows.length - 1; i >= 0; i--) {
                if (match(draftRows[i], where)) { draftRows.splice(i, 1); count++; }
            }
            return { count };
        },
    };

    const prisma = {
        transaction: t,
        pendingDraft,
        chatHistory: { create: async () => {}, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
        reportQueue: { findMany: async () => [], create: async () => {}, deleteMany: async () => ({ count: 0 }), update: async () => {} },
        $connect: async () => {}, $queryRaw: async () => [{ '?column?': 1 }],
        $transaction: async (arg) => {
            if (typeof arg === 'function') {
                const txSnap = rows.map(r => ({ ...r }));
                const draftSnap = draftRows.map(r => ({ ...r }));
                try {
                    return await arg(prisma);
                } catch (e) {
                    rows.length = 0; txSnap.forEach(r => rows.push(r));
                    draftRows.length = 0; draftSnap.forEach(r => draftRows.push(r));
                    throw e;
                }
            }
            const out = []; for (const p of arg) out.push(await p); return out;
        },
    };
    return prisma;
}

// ==========================================
// 🧪 ПІДМІНА ЗАЛЕЖНОСТЕЙ ТА ЗАВАНТАЖЕННЯ ОБРОБНИКІВ
// ==========================================
module.exports = function load({ ai, env = {} }) {
    const handlers = { commands: {}, on: {}, actions: [], post: {}, get: {}, use: [] };
    const sent = [];
    const prisma = makeDb();
    const handleUpdateCalls = [];
    let msgSeq = 1;

    const mocks = {
        dotenv: { config() {} },
        express: Object.assign(() => ({ disable() {}, use() {}, post: (p, fn) => { handlers.post[p] = fn; }, get: (p, fn) => { handlers.get[p] = fn; }, listen() {} }), { json: () => {} }),
        'node-cron': { schedule() {} },
        telegraf: {
            Telegraf: class {
                constructor() {
                    this.telegram = {
                        sendMessage: async (...a) => { sent.push(a); return { message_id: ++msgSeq }; },
                        sendChatAction: async () => {},
                        setMyCommands: async () => {},
                        setWebhook: async () => {},
                        deleteMessage: async () => {},
                        editMessageText: async (...a) => { sent.push(['edit', ...a]); },
                        sendDocument: async () => {}
                    };
                }
                use(fn) { handlers.use.push(fn); } catch() {} start() {} hears() {} action(re, fn) { handlers.actions.push([re, fn]); }
                command(n, fn) { [].concat(n).forEach(x => { handlers.commands[x] = fn; }); } on(e, fn) { handlers.on[e] = fn; } async handleUpdate(b) { handleUpdateCalls.push(b); }
            },
            Markup: { inlineKeyboard: (x) => ({ kb: x }), button: { callback: (a, b) => ({ a, b }) } },
        },
        '@prisma/client': { PrismaClient: class { constructor() { return prisma; } }, Prisma: { Decimal } },
        './fallback-ai': ai,
    };
    const orig = Module._load;
    Module._load = function (req, parent, isMain) { if (req in mocks) return mocks[req]; return orig.call(this, req, parent, isMain); };
    for (const k of ['MONO_CARD_ACCOUNT_ID', 'OWN_JAR_NAMES', 'SELF_TRANSFER_PATTERNS', 'NOVAPAY_OUT_PATTERNS']) {
        delete process.env[k];
    }
    Object.assign(process.env, { MY_CHAT_ID: '111', MONO_SECRET: 'm'.repeat(40), TELEGRAM_WEBHOOK_SECRET: 't'.repeat(40), BOT_TOKEN: 'tok', PORT: '0' }, env);
    delete process.env.RENDER_EXTERNAL_URL;
    const prevUnhandled = process.listeners('unhandledRejection');
    for (const f of ['index.js', 'stats-engine.js', 'monthly-analytics.js', 'monthly-ai.js', 'categories.js', 'monobank-rules.js', 'reply-fix.js']) {
        delete require.cache[path.resolve('./' + f)];
    }
    require('./index.js');
    for (const fn of process.listeners('unhandledRejection')) {
        if (!prevUnhandled.includes(fn)) process.removeListener('unhandledRejection', fn);
    }
    Module._load = orig;
    // 💬 Створюємо повторно використовуваний mock-контекст Telegram-команд.
    const mkCtx = (text, extra = {}) => ({
        from: { id: 111 },
        chat: { id: 111, type: 'private' },
        message: { text },
        replies: [],
        reply(m) { this.replies.push(String(m)); return Promise.resolve({ message_id: ++msgSeq }); },
        replyWithHTML(m) { this.replies.push(String(m)); return Promise.resolve({ message_id: ++msgSeq }); },
        sendChatAction: async () => {},
        answerCbQuery: async () => {},
        editMessageText: async (...a) => { sent.push(['edit', ...a]); },
        telegram: {
            editMessageText: async (...a) => { sent.push(['edit', ...a]); },
            deleteMessage: async () => {},
            sendDocument: async () => {},
            sendChatAction: async () => {}
        },
        ...extra
    });
    return { handlers, prisma, sent, mkCtx, handleUpdateCalls };
};