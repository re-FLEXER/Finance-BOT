// ==========================================
// 🏷️ ФІКСОВАНИЙ ENUM КАТЕГОРІЙ ТА FAST-PATH МЕРЧАНТИ
// ==========================================

const EXPENSE_CATEGORIES = [
    'Продукти',
    'Кафе та ресторани',
    'Транспорт',
    'Здоров\'я та аптека',
    'Гігієна та догляд',
    'Побут та дім',
    'Одяг та взуття',
    'Підписки та зв\'язок',
    'Подарунки',
    'Розваги',
    'Книги та освіта',
    'Пошта та доставка',
    'Сім\'я',
    'Спорт',
    'Документи та держпослуги',
    'Комісії банку',
    'Інше'
];

const INCOME_CATEGORIES = [
    'Зарплата',
    'Кешбек',
    'Подарунки / Бонуси',
    'Інше'
];

const SERVICE_CATEGORIES = [
    'Переказ',
    'Зняття готівки',
    'Збереження',
    'Зняття зі збережень',
    'Коригування',
    'Борг'
];

const ALL_ALLOWED_CATEGORIES = [
    ...new Set([...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, ...SERVICE_CATEGORIES])
];

// 🛡️ Ручні перевизначення для магазинів із кривими терміналами (наприклад, «вода -> алкоголь»).
// Просто додай рядок: { match: 'назва_магазину_з_виписки', category: 'Продукти' }
const MERCHANT_OVERRIDES = [
    // { match: 'назва магазину', category: 'Продукти' },
];

// ⚡ Fast-Path словник частих точок із виписки (категоризація за 1 мс без AI).
// Примітка: «Нова пошта» обробляється окремо в monobank-rules.js (через поріг наложки 250 грн).
const FAST_PATH_MERCHANTS = [
    // Продукти
    { match: 'атб', category: 'Продукти' },
    { match: 'сільпо', category: 'Продукти' },
    { match: 'сім-23', category: 'Продукти' },
    { match: 'сім 23', category: 'Продукти' },
    { match: 'сімі', category: 'Продукти' },
    { match: 'стовпинські ковбаси', category: 'Продукти' },
    { match: 'dlyavas', category: 'Продукти' },
    { match: 'dlya vas', category: 'Продукти' },
    { match: 'spar', category: 'Продукти' },
    { match: 'копійочка', category: 'Продукти' },
    { match: 'market miks', category: 'Продукти' },
    { match: 'ratatui', category: 'Продукти' },

    // Кафе та ресторани
    { match: 'iq pizza', category: 'Кафе та ресторани' },
    { match: 'coffeefood novik', category: 'Кафе та ресторани' },
    { match: 'kaviarnia green', category: 'Кафе та ресторани' },
    { match: 'restoran baza', category: 'Кафе та ресторани' },
    { match: 'verbena', category: 'Кафе та ресторани' },
    { match: 'expirenza', category: 'Кафе та ресторани' },

    // Транспорт
    { match: 'city card', category: 'Транспорт' },
    { match: 'ontaxi', category: 'Транспорт' },

    // Здоров'я та аптека (конкретні мережі)
    { match: 'подорожник', category: 'Здоров\'я та аптека' },
    { match: 'аптека 3i', category: 'Здоров\'я та аптека' },
    { match: 'аптека 9-1-1', category: 'Здоров\'я та аптека' },
    { match: 'аптека доброго дня', category: 'Здоров\'я та аптека' },

    // Гігієна та догляд
    { match: 'eva', category: 'Гігієна та догляд', exactWord: true },
    { match: 'барбершоп', category: 'Гігієна та догляд' },

    // Побут та дім
    { match: 'аврора', category: 'Побут та дім' },
    { match: 'himmarket', category: 'Побут та дім' },

    // Підписки та зв'язок
    { match: 'spotify', category: 'Підписки та зв\'язок' },
    { match: 'київстар', category: 'Підписки та зв\'язок' },
    { match: 'google', category: 'Підписки та зв\'язок' },

    // Книги та освіта
    { match: 'vivat', category: 'Книги та освіта' },
    { match: 'автомобільна школа', category: 'Книги та освіта' }
];

// 🔄 Аліаси для зведення синонімів від AI до строгого Enum.
const CATEGORY_ALIASES = {
    'їжа': 'Продукти',
    'супермаркет': 'Продукти',
    'напої': 'Продукти',
    'ресторани': 'Кафе та ресторани',
    'кафе': 'Кафе та ресторани',
    'кав\'ярні': 'Кафе та ресторани',
    'кава': 'Кафе та ресторани',
    'фастфуд': 'Кафе та ресторани',
    'таксі': 'Транспорт',
    'проїзд': 'Транспорт',
    'ліки': 'Здоров\'я та аптека',
    'аптека': 'Здоров\'я та аптека',
    'здоров\'я': 'Здоров\'я та аптека',
    'медицина': 'Здоров\'я та аптека',
    'гігієна': 'Гігієна та догляд',
    'краса': 'Гігієна та догляд',
    'косметика': 'Гігієна та догляд',
    'догляд': 'Гігієна та догляд',
    'побут': 'Побут та дім',
    'побутова хімія': 'Побут та дім',
    'дім': 'Побут та дім',
    'одяг': 'Одяг та взуття',
    'взуття': 'Одяг та взуття',
    'підписки': 'Підписки та зв\'язок',
    'мобільний зв\'язок': 'Підписки та зв\'язок',
    'зв\'язок': 'Підписки та зв\'язок',
    'сервіс': 'Підписки та зв\'язок',
    'сервіси': 'Підписки та зв\'язок',
    'подарунок': 'Подарунки',
    'кіно': 'Розваги',
    'ігри': 'Розваги',
    'книги': 'Книги та освіта',
    'освіта': 'Книги та освіта',
    'пошта': 'Пошта та доставка',
    'доставка': 'Пошта та доставка',
    'документи': 'Документи та держпослуги',
    'комісії': 'Комісії банку',
    'комісія': 'Комісії банку',
    'заощадження': 'Збереження',
    'перекази': 'Переказ',
    'переказ коштів': 'Переказ',
    'переказ на картку': 'Переказ',
    'поповнення картки': 'Переказ',
    'погашення': 'Борг',
    'погашення боргу': 'Борг',
    'повернення': 'Борг',
    'пасив': 'Борг',
    'актив': 'Борг',
    'дохід': 'Інше',
    'покупки': 'Інше',
    'послуги': 'Інше',
    'загальне': 'Інше'
};

// 🚫 Заборонені категорії (ніколи не потрапляють у БД).
const BLOCKED_CATEGORIES = new Set(['алкоголь', 'тютюн', 'вейпінг', 'вейп', 'alcohol', 'tobacco']);

function matchesRule(lowerDesc, rule) {
    if (rule.exactWord) {
        const escaped = rule.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, 'iu').test(lowerDesc);
    }
    return lowerDesc.includes(rule.match);
}

/**
 * ⚡ Шукає категорію у Merchant Overrides та Fast-Path словнику без виклику AI.
 * @param {string} description — опис транзакції.
 * @returns {string|null} Назва категорії з Enum або null.
 */
function matchFastPathCategory(description) {
    if (!description || typeof description !== 'string') return null;
    const lowerDesc = description.toLowerCase().trim();

    for (const rule of MERCHANT_OVERRIDES) {
        if (matchesRule(lowerDesc, rule)) return rule.category;
    }
    for (const rule of FAST_PATH_MERCHANTS) {
        if (matchesRule(lowerDesc, rule)) return rule.category;
    }
    return null;
}

/**
 * 🛡️ Приводить будь-яку категорію від AI до дозволеного Enum.
 * @param {string} rawCategory — сира категорія від AI.
 * @param {string} [type='expense'] — тип транзакції.
 * @returns {string} Валідна категорія з Enum.
 */
function normalizeCategory(rawCategory, type = 'expense') {
    const allowedByType = type === 'income'
        ? INCOME_CATEGORIES
        : ['transfer', 'saving', 'withdraw_saving', 'i_owe', 'take_debt', 'pay_debt', 'owe_me', 'get_debt'].includes(type)
            ? SERVICE_CATEGORIES
            : EXPENSE_CATEGORIES;

    const fallback = type === 'transfer' ? 'Переказ'
        : type === 'saving' ? 'Збереження'
        : type === 'withdraw_saving' ? 'Зняття зі збережень'
        : ['i_owe', 'take_debt', 'pay_debt', 'owe_me', 'get_debt'].includes(type) ? 'Борг'
        : 'Інше';

    if (!rawCategory || typeof rawCategory !== 'string') return fallback;
    const trimmed = rawCategory.trim();
    if (!trimmed) return fallback;

    const lower = trimmed.toLowerCase();
    if (BLOCKED_CATEGORIES.has(lower)) {
        console.warn(`🚫 Заборонена категорія "${trimmed}" відхилена → замінено на "${fallback}"`);
        return fallback;
    }

    const directMatch = allowedByType.find((c) => c.toLowerCase() === lower);
    if (directMatch) return directMatch;

    const aliased = CATEGORY_ALIASES[lower];
    if (aliased && allowedByType.includes(aliased)) return aliased;

    // Якщо категорія є у загальному списку (напр. "Подарунки" для доходу або навпаки)
    if (type === 'income' && lower === 'подарунки') return 'Подарунки / Бонуси';

    const anyDirect = ALL_ALLOWED_CATEGORIES.find((c) => c.toLowerCase() === lower);
    if (anyDirect && allowedByType.includes(anyDirect)) return anyDirect;

    console.warn(`⚠️ Категорія поза Enum "${trimmed}" (type=${type}) → замінено на "${fallback}"`);
    return fallback;
}

/**
 * 📐 Формує сувору JSON-схему (responseSchema) для Gemini з жорстким Enum категорій.
 * @param {string[]} allowedTypes — дозволені типи операцій.
 * @param {string[]} allowedCategories — дозволені категорії з Enum.
 * @returns {object} Схема для generationConfig.responseSchema.
 */
function buildClassificationSchema(allowedTypes, allowedCategories) {
    return {
        type: 'OBJECT',
        properties: {
            type: { type: 'STRING', enum: allowedTypes },
            category: { type: 'STRING', enum: allowedCategories },
            workspace: { type: 'STRING', enum: ['Особисте', 'Проєкт'] }
        },
        required: ['type', 'category', 'workspace']
    };
}

module.exports = {
    EXPENSE_CATEGORIES,
    INCOME_CATEGORIES,
    SERVICE_CATEGORIES,
    ALL_ALLOWED_CATEGORIES,
    MERCHANT_OVERRIDES,
    FAST_PATH_MERCHANTS,
    matchFastPathCategory,
    normalizeCategory,
    buildClassificationSchema
};