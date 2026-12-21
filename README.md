<div align="center">

# 💸 Finance BOT `v5.1`

**Особиста фінансова телеметрія та CFO-аналітика в Telegram**  
*Monobank Webhook · PostgreSQL (Supabase) + Prisma ORM · Groq-First 3-Tier AI Cascade*

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Telegram](https://img.shields.io/badge/Telegraf-Telegram%20Bot-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://telegraf.js.org/)
[![Groq](https://img.shields.io/badge/AI%20Main-Groq%20120B%20%E2%86%92%20Qwen%2027B-F55036?style=for-the-badge)](https://groq.com/)
[![Gemini](https://img.shields.io/badge/AI%20Emergency-Gemini%203.5%20Flash--Lite-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://ai.google.dev/)
[![Tests](https://img.shields.io/badge/Regression%20Suite-72%2F72%20PASS-22c55e?style=for-the-badge)](#-тестування-та-пісочниця)
[![Code Style](https://img.shields.io/badge/ESLint-Clean-4B32C3?style=for-the-badge&logo=eslint&logoColor=white)](#-тестування-та-пісочниця)

[Архітектура](#-архітектура-системи) · [AI-Каскад](#-groq-first-ai-каскад) · [Телеметрія та CFO-звіт](#-телеметрія-та-cfo-аналітика) · [Reply-to-Fix](#%EF%B8%8F-reply-to-fix-та-безпечні-чернетки) · [Команди](#-команди-бота) · [Деплой](#%EF%B8%8F-встановлення-та-деплой) · [Тести](#-тестування-та-пісочниця)

</div>

---

> [!NOTE]
> **Філософія v5.1:** жодної «AI-води» там, де працює чиста математика. Банківські події спершу проходять детермінований шар правил, щоденний підсумок формується миттєво без викликів LLM, місячна оцінка `1–10` і критичний `⚠️ Фокус` обчислюються формулами, а AI використовується точково — там, де справді потрібне розуміння контексту (класифікація нестандартних чеків, Reply-to-Fix, CFO-вердикт і `/advice`).

## ✨ Ключові можливості

| Модуль | Що реалізовано |
|---|---|
| ⚡ **Pre-AI Monobank Engine** | Ізоляція основної картки, власні vs чужі Банки, спліт комісій ATM/NovaPay, самоперекази з inline-кнопками, авто-`refund`, поріг наложки Нової пошти та Fast-Path мерчантів **без витрати AI-токенів**. |
| 🚀 **Groq-First 3-Tier AI** | Каскад `Groq GPT-OSS-120B` → `Groq Qwen 3.8 27B` → `Gemini 3.5 Flash-Lite` із таймаутами на кожному рівні, миттєвим failover (`maxRetries: 0`) та очищенням `<think>`-тегів. |
| 📊 **Щоденна телеметрія** | Миттєвий вечірній дашборд без AI-коментарів: баланс картки й готівки, капітал, пульс місяця (`X/28..31 дн.`), топ-категорія та маркер великої покупки (`≥10%` від залишку картки). |
| 🧾 **Місячний CFO-аудит** | Детермінована оцінка `1–10`, реальні факти з транзакцій БД (найбільший чек, частота/стрибок), умовний `⚠️ Фокус` за 5 жорсткими тригерами та стислий вердикт CFO. |
| ✏️ **Reply-to-Fix + Diff-Preview** | Корекція або спліт будь-якого чека через Telegram Reply: AI будує план → `PendingDraft` показує *Було → Стане* → атомарний коміт `Serializable` або розумний `/undo` з відновленням оригіналу. |
| 🧮 **Нетто-математика в копійках** | Цілочисельна арифметика без float-дрейфу, `refund` зменшує витрати (з окремим обліком міжмісячних повернень `priorMonthRefunds`), окремі баланси картки, готівки, Банки та боргів. |
| 🧪 **Ізольована пісочниця** | Подвійний захист (`X-Test-Mode: true` + `id: test_*`), ізоляція `is_test: true` у БД, власні `/test_stats`, `/test_report` та `/test_clean` + 72 офлайн-тести за ~60ms. |

---

## 🧭 Архітектура системи

### Потік обробки подій Monobank

```mermaid
flowchart TD
    A[🏦 Monobank Webhook POST /monobank/:secret] --> B{timingSafeEqual + Валідація payload}
    B -- ❌ 403 / 400 --> X[Відхилено + Security Log]
    B -- ✅ OK --> C{Ідемпотентність за monoId}
    C -- Дубль --> D[200 OK · Ігнор]
    C -- Нова подія --> E[⚙️ monobank-rules.js · Pre-AI Шар]

    E -->|Чужий рахунок / Депозит| D
    E -->|Власна Банка| F[saving / withdraw_saving · 0 AI]
    E -->|ATM / NovaPay Out| G[Cash Split: transfer + комісія · batchId]
    E -->|Самопереказ| H[3 Inline-кнопки: ЗП / Готівка / Повернення]
    E -->|Скасування / Кешбек / НП / Fast-Path| I[Миттєва категорія · 0 AI]
    E -->|Невідомий мерчант| J[🤖 fallback-ai.js · 3-Tier Cascade]

    J --> K[🏷️ categories.js · Суворий Enum]
    F & G & H & I & K --> L[(🐘 PostgreSQL / Supabase · Prisma)]
    L --> M[📲 Сповіщення в Telegram + Reply-to-Fix]
```

### 🌳 Структура проєкту

```text
Finance-BOT/
├── index.js                 # Express-сервер, Telegraf-бот, whitelist, команди, webhook, cron
├── fallback-ai.js           # 3-рівневий AI-каскад: Groq 120B → Groq Qwen 27B → Gemini 3.5 Flash-Lite
├── monobank-rules.js        # Детерміновані Pre-AI правила для подій Monobank
├── categories.js            # Суворий Enum категорій, aliases, blocklist, Fast-Path, responseSchema
├── reply-fix.js             # AI-план корекції, Diff-Preview, PendingDraft, Serializable commit
├── stats-engine.js          # Цілочисельна математика балансів, боргів, нетто-витрат і капіталу
├── monthly-analytics.js     # Агрегати місяця, формула оцінки 1–10, факти з БД і 5 тригерів Фокусу
├── monthly-ai.js            # Суворий CFO-промпт для вердикту та умовного блоку Фокус
├── export-helpers.js        # CSV (UTF-8 BOM + захист від CSV-ін'єкцій) та JSON-бекапи
├── prisma/
│   └── schema.prisma        # Моделі Transaction, PendingDraft, ChatHistory, ReportQueue
├── test-harness.js          # Ізольований mock Prisma, Telegram, Express, cron і AI
├── regression-test.js       # Vitest-style CLI раннер: 72 регресійні тести (блоки A–I)
├── stress-test.js           # Навантажувальні та security-перевірки (--security-only)
├── check-groq-models.js     # Діагностика доступних моделей Groq
├── check-gemini-models.js   # Діагностика доступних моделей Gemini та тест Flash-Lite
└── test-api.http            # HTTP-сценарії S1–S8 для живої ізольованої пісочниці
```

---

## 🤖 Groq-First AI-Каскад

У v5.1 основний трафік переведено на **Groq** — відповіді прилітають за **0.5–1.5 секунди** замість очікування черг і таймаутів. Кожен рівень каскаду має власний таймаут (`12s` інтерактивний / `30s` для звітів), `maxRetries: 0` для миттєвого перемикання та перевірку валідності JSON/непорожньої відповіді.

```mermaid
flowchart LR
    REQ([Запит бота]) --> L1["1️⃣ Groq · openai/gpt-oss-120b\n(Main · ~0.5–1.5s)"]
    L1 -- OK + Valid JSON --> OUT([✅ Відповідь])
    L1 -- 429 / 503 / Timeout --> L2["2️⃣ Groq · qwen/qwen3.8-27b\n(Backup 1 · окремий ліміт + strip &lt;think&gt;)"]
    L2 -- OK + Valid JSON --> OUT
    L2 -- Error / Timeout --> L3["3️⃣ Gemini · gemini-3.5-flash-lite\n(Emergency · незалежний провайдер + responseSchema)"]
    L3 -- OK + Valid JSON --> OUT
    L3 -- All Down --> ERR([❌ ALL_AI_PROVIDERS_DOWN])
```

| Ешелон | Провайдер | Модель | Роль | Особливість |
|---|---|---|---|---|
| **1. Main** | Groq | `openai/gpt-oss-120b` | Основна робоча модель | Найвища точність класифікації, CFO-вердикту та `/advice` |
| **2. Backup 1** | Groq | `qwen/qwen3.8-27b` | Резерв при ліміті 120B | Незалежний ліміт у Groq; автоочищення `<think>...</think>` |
| **3. Emergency** | Google AI | `gemini-3.5-flash-lite` | Аварійний інший вендор | Легка модель без довгих зависань + нативний `responseSchema` |

---

## 📊 Телеметрія та CFO-аналітика

### 1. Щоденний дашборд (23:54 Europe/Kyiv & `/test_report`)

Повністю детермінований звіт без AI-затримок і без черг. Автоматично враховує реальну кількість днів у місяці (`28 / 29 / 30 / 31`) і підсвічує лише суттєві витрати дня (`≥ 10%` від залишку картки до витрати).

```text
📊 Підсумок дня — 21 грудня
🟢 Доходи: +10 000.00 грн
🔴 Витрати: -2 650.00 грн
• Одяг та взуття: 2 500.00 грн (−25% залишку картки)
• Продукти: 150.00 грн

💳 Картка: 7 350.00 грн | 💵 Готівка: 0.00 грн
💰 Капітал: 7 350.00 грн

📊 Пульс грудня (21/31 дн.):
• Витрачено: 2 650.00 грн
• Баланс місяця: +7 350.00 грн
• Топ-категорія: Одяг та взуття — 2 500.00 грн (94%)
```

### 2. Місячний CFO-аудит (`/monthly` & останній день місяця о 23:55)

Замість суб'єктивних оцінок і «прожарки заради прожарки» звіт поєднує **жорстку математику коду** зі стислим резюме фінансового директора.

```text
📅 Фінансовий підсумок — грудень 2026 (Оцінка: 8/10)

🟢 Доходи: 2 271.00 грн
🔴 Витрати: 661.90 грн (29% від доходу)
⚖️ Баланс місяця: +1 609.10 грн (норма заощаджень: 71%)

💳 Картка: 8 072.21 грн | 💵 Готівка: 0.00 грн
🟡 Збереження: 4 300.00 грн (0.00 за місяць)
💰 Чистий капітал: 12 372.21 грн

📂 Топ-категорії:
  1. Інше: 270.00 грн (41%)
  2. Транспорт: 220.00 грн (33%)
  3. Побут та дім: 92.00 грн (14%)
  4. Продукти: 79.90 грн (12%)

🔍 Факти місяця:
• Найбільший чек: 270.00 грн — Інше (41% витрат місяця)
• Найчастіша категорія: Інше — 1 чек (середній 270.00 грн)

🗣 Вердикт:
Місяць успішний: доходи значно перевищують витрати, заощадження 71%.

🤖 Groq (GPT-OSS-120B)
```

<details>
<summary>📐 <strong>Як рахується чесна оцінка <code>1–10</code> та коли з'являється <code>⚠️ Фокус</code></strong></summary>

#### Детермінована формула оцінки (`computeMonthlyRating`)
Якщо доходів за місяць ще `0 грн`, оцінка не виставляється (`null`). Інакше:

| Складова | Умова | Бали |
|---|---|---:|
| **База** *(залишок % від доходу)* | `≥ 40%` · `30–39%` · `20–29%` · `10–19%` · `3–9%` · `0–2%` · `-1..-15%` · `< -15%` | `8` · `7` · `6` · `5` · `4` · `3` · `2` · `1` |
| **Бонус Банки** | Чисте поповнення збережень `≥ 20%` доходу / `> 0` | `+2` / `+1` |
| **Штраф подушки** | Знято зі збережень більше, ніж покладено (`netSavingsMonth < 0`) | `−1` |
| **Штраф боргів** | Нові борги за місяць або є активний борг при витратах `> 80%` і `0` погашень | `−1` |
| **Межі** | Підсумковий рейтинг затискається в діапазоні | `1 .. 10` |

#### 5 тригерів блоку `⚠️ Фокус` (`detectCriticalFocus`)
Якщо жоден тригер не спрацював — блок **`⚠️ Фокус` гарантовано прихований** (навіть якщо AI спробує його заповнити):

1. `DEFICIT` — витрати перевищили доходи (`витрати > доходів`).
2. `NEAR_ZERO` — витрачено `≥ 85%` місячного доходу.
3. `SAVINGS_DRAIN` — чистий відтік із Банки за місяць.
4. `UNPAID_DEBT` — є активний борг і `0 грн` погашення за місяць.
5. `CATEGORY_SPIKE` — одна *небазова* категорія (Кафе, Розваги, Подарунки, Інше тощо) забрала `≥ 30%` витрат і `≥ 1 500 грн`, або виросла на `≥ +50%` і `≥ +1 000 грн` до минулого місяця.

</details>

---

## 🏦 Monobank: правила та категорії

<details>
<summary>⚙️ <strong>Повний ланцюг детермінованих правил <code>monobank-rules.js</code> (виконується до AI)</strong></summary>

1. **Ізоляція основного рахунку:** якщо заданий `MONO_CARD_ACCOUNT_ID`, вебхуки з інших рахунків (зокрема окремих Банок) ігноруються → 0 дублів.
2. **Власні Банки (`OWN_JAR_NAMES`):** поповнення → `saving` (`Збереження`), зняття → `withdraw_saving` (`Зняття зі збережень`). Внески в чужі Банки (донати) лишаються витратами.
3. **Готівка та NovaPay (`NOVAPAY_OUT_PATTERNS`):** зняття в ATM (MCC `6011`) і вихідний NovaPay розкладаються на `transfer` (`card → cash`) + окрему витрату `Комісії банку` з одним `batchId`.
4. **Вхідний самопереказ (`SELF_TRANSFER_PATTERNS` / термінал):** бот не вгадує, а надсилає 3 inline-кнопки: **Дохід / ЗП**, **Закинув свою готівку** (`cash → card`) або **Повернення переказу** (`refund`).
5. **Повернення та кешбек:** `Скасування.` / `refund` → авто-`refund` (категорія через Fast-Path або `Інше`); кешбек → `income` (`Кешбек`).
6. **Поріг Нової пошти:** `≤ 250 грн` → `Пошта та доставка`; `> 250 грн` → `Інше` + підказка про можливу наложку для Reply-to-Fix.
7. **Сліпа маска картки (`123456******7890`):** без AI → `Інше` із підказкою уточнити призначення.
8. **Fast-Path мерчантів:** `FAST_PATH_MERCHANTS` і `MERCHANT_OVERRIDES` миттєво класифікують відомих продавців (АТБ, Сільпо тощо) без звернення до LLM.
9. **AI Fallback:** лише решта нестандартних описів іде в `fallback-ai.js` і проходить через `normalizeCategory()`.

</details>

<details>
<summary>🏷️ <strong>Суворий Enum категорій (17 витрат · 4 доходи · 6 службових)</strong></summary>

| Тип | Дозволені значення |
|---|---|
| **Витрати (17)** | `Продукти` · `Кафе та ресторани` · `Транспорт` · `Здоров'я та аптека` · `Гігієна та догляд` · `Побут та дім` · `Одяг та взуття` · `Підписки та зв'язок` · `Подарунки` · `Розваги` · `Книги та освіта` · `Пошта та доставка` · `Сім'я` · `Спорт` · `Документи та держпослуги` · `Комісії банку` · `Інше` |
| **Доходи (4)** | `Зарплата` · `Кешбек` · `Подарунки / Бонуси` · `Інше` |
| **Службові (6)** | `Переказ` · `Зняття готівки` · `Збереження` · `Зняття зі збережень` · `Коригування` · `Борг` |

> [!TIP]
> Небажані та вигадані AI категорії блокуються на рівні `normalizeCategory()` і автоматично приводяться до безпечного значення Enum (`Інше`, `Переказ`, `Збереження` тощо).

</details>

---

## ✏️ Reply-to-Fix та безпечні чернетки

Будь-яку транзакцію Monobank або звичайне текстове повідомлення з витратою можна розбити, виправити чи доповнити через **Telegram Reply** — без ризику зламати баланс.

```mermaid
sequenceDiagram
    actor User as 👤 Власник
    participant Bot as 🤖 Finance BOT
    participant AI as 🧠 Groq-First AI
    participant DB as 🐘 PostgreSQL

    User->>Bot: Reply на чек («мамина посилка: 400 транзит, 100 решта кешем»)
    Bot->>AI: Оригінальний чек + інструкція користувача
    AI-->>Bot: JSON-план (update / create / delete, до 10 дій)
    Bot->>DB: Зберегти PendingDraft (status: PENDING, БД транзакцій не змінена)
    Bot-->>User: Diff-Preview (Було → Стане + ⚠️ при розбіжності картки)
    opt Ітеративне уточнення
        User->>Bot: Reply на Preview («виправ суму...»)
        Bot->>DB: Оновити PendingDraft
    end
    User->>Bot: Натискає «✅ Підтвердити»
    Bot->>DB: Prisma $transaction (Serializable) + batchId + previousState
    Bot-->>User: ✅ Застосовано (доступний розумний /undo)
```

* **Розумний `/undo`:** для звичайних операцій м'яко видаляє останній запис або весь `batchId`; для корекції Reply-to-Fix — відновлює збережений `previousState` оригінального чека Monobank і видаляє додані записи пакета.
* **Швидкий шлях `/add <сума> <опис>`:** класифікує й одразу записує операцію (також підтримує подальший Reply-to-Fix).

---

## 🧮 Фінансова математика та розклад

| Принцип | Реалізація |
|---|---|
| **Точність без float-дрейфу** | Усі суми агрегуються в цілих копійках (`Math.round(amount * 100)`) і форматуються у гривні лише на виводі. |
| **Нетто-витрати** | `max(0, витрати − refund)` у межах категорії; повернення не роздувають доходи. Надлишок за минулі місяці виноситься в `priorMonthRefunds`. |
| **Чистий капітал** | `Картка + Готівка + Збереження (Банка) + Мені винні − Я винен`. |
| **Борги з джерелами** | `take_debt` / `pay_debt` / `owe_me` / `get_debt` окремо підтримують `card` і `cash`. |
| **Статистика `/stats`** | Фокус на особистому бюджеті та чистому капіталі (проєктний блок прихований в інтерфейсі для чистоти телеметрії). |

### 🗓️ Автоматичні задачі (Europe/Kyiv)

| Розклад | Задача |
|---|---|
| **Щодня о 23:54** | Миттєвий щоденний дашборд телеметрії (без AI-запитів). |
| **Останній день місяця о 23:55** | Автоматичний місячний CFO-підсумок (перевіряється, чи завтра 1-ше число). |
| **Щонеділі о 23:00** | Повний JSON-бекап бази (`Transaction`, `ChatHistory`, `ReportQueue`) власнику в Telegram. |

---

## 🤖 Команди бота

> Приймаються суми як із крапкою (`358.36`), так і з комою (`358,36`). Усі команди працюють виключно у приватному чаті власника (`MY_CHAT_ID`).

<details open>
<summary>📋 <strong>Повний довідник команд</strong></summary>

| Група | Команда | Призначення |
|---|---|---|
| **Аналітика** | `/stats` | Поточні баланси, збереження, борги та чистий капітал. |
| | `/monthly` | Місячний CFO-підсумок (оцінка `1–10`, факти з БД, вердикт, умовний фокус). |
| | `/export` · `/export month` | Експорт CSV усієї історії або поточного місяця (UTF-8 BOM, без тестових записів). |
| **Баланси** | `/setbalance <сума>` | Задати початковий залишок картки. |
| | `/sync <сума>` | Вирівняти баланс картки за фактом без зміни початкової точки. |
| | `/sync_cash <сума>` | Вирівняти фактичний залишок готівки. |
| | `/setsavings <сума>` | Задати поточний обсяг збережень (Банки). |
| | `/withdraw <сума>` | Зняти кошти зі збережень (`alias: /withdrawsavings`). |
| **Операції** | `/add <сума> <опис>` | Швидко класифікувати й додати ручну операцію. |
| | `/undo` | Скасувати останню операцію/пакет або відкотити Reply-to-Fix до оригіналу. |
| **Борги** | `/debt <сума> <хто>` · `/lend <сума> <кому>` | Зафіксувати пасив (я винен) або актив (мені винні). |
| | `/paydebt <сума>` · `/getdebt <сума>` | Зафіксувати погашення або повернення боргу. |
| **AI-Радник** | `/advice` · `/endadvice` | Діалоговий режим без запису тексту в транзакції (`aliases: /advisor, /ask, /exit, /stop, /off`). |
| **Пісочниця** | `/test_stats` · `/test_report` · `/test_clean` | Статистика, пробний денний дашборд і повне очищення `is_test: true`. |
| **Система** | `/start` · `/help` · `/reset` | Статус бота, довідка (`/commands`) та двоетапне скидання з обов'язковим JSON-бекапом. |

</details>

---

## 🔐 Безпека та цілісність даних

* **Strict Whitelist:** приватні команди доступні лише `MY_CHAT_ID` у `private`-чаті. Групи блокуються; сторонні спроби відправляють власнику алерт із cooldown **60 сек**.
* **Timing-Safe Secrets:** `MONO_SECRET` і `TELEGRAM_WEBHOOK_SECRET` (мінімум 32 символи) перевіряються через `crypto.timingSafeEqual`.
* **Injection Protection:** HTML-екранування для Telegram (`parse_mode: HTML`) та захист від CSV-ін'єкцій формул (`=`, `+`, `-`, `@`) у `export-helpers.js`.
* **Атомарність та ідемпотентність:** унікальний `monoId`, групування сплітів за `batchId`, транзакції Prisma з ізоляцією `Serializable` та обов'язковий JSON-бекап перед `/reset`.

---

## ⚙️ Встановлення та деплой

### Швидкий локальний старт

```bash
git clone [https://github.com/re-FLEXER/Finance-BOT.git](https://github.com/re-FLEXER/Finance-BOT.git)
cd Finance-BOT
npm install
npx prisma migrate dev
npm start
```

<details>
<summary>🔑 <strong>Змінні середовища (<code>.env</code>)</strong></summary>

> [!IMPORTANT]
> Ніколи не коміть `.env` у git. Для `MONO_SECRET` і `TELEGRAM_WEBHOOK_SECRET` використовуй криптографічно стійкі рядки довжиною **від 32 символів**.

| Змінна | Обов'язкова | Приклад | Призначення |
|---|---:|---|---|
| `BOT_TOKEN` | Так | `123456:telegram-token` | Токен бота з `@BotFather`. |
| `MY_CHAT_ID` | Так | `123456789` | Telegram ID власника (whitelist). |
| `DATABASE_URL` | Так | `postgresql://user:pass@host:6543/db?pgbouncer=true` | Pooled-з'єднання PostgreSQL (Supabase) для Prisma. |
| `DIRECT_URL` | Так | `postgresql://user:pass@host:5432/db` | Пряме з'єднання PostgreSQL для `prisma migrate`. |
| `GROQ_API_KEY` | Так (Main AI) | `gsk_your_groq_api_key` | Основний AI-провайдер (`GPT-OSS-120B` та `Qwen 3.8 27B`). |
| `GEMINI_API_KEY` | Так (Emergency AI) | `AIza_your_gemini_api_key` | Аварійний провайдер (`gemini-3.5-flash-lite`). |
| `MONO_SECRET` | Так (Webhook) | `replace-with-32-plus-random-chars` | Секретний сегмент URL `/monobank/:secret`. |
| `TELEGRAM_WEBHOOK_SECRET` | Так на Render | `replace-with-another-32-plus-chars` | Заголовок `X-Telegram-Bot-Api-Secret-Token`. |
| `MONO_CARD_ACCOUNT_ID` | Рекомендовано | `0a1b2c3d...` | ID основної картки Monobank (відсікає дублі з Банок). |
| `OWN_JAR_NAMES` | Опційна | `Подушка безпеки,Резерв` | CSV-список назв власних Банок. |
| `SELF_TRANSFER_PATTERNS` | Опційна | `Ivan Petrenko,переказ від себе` | CSV-патерни вхідних самопереказів. |
| `NOVAPAY_OUT_PATTERNS` | Опційна | `517547******1703,novapay` | CSV-патерни вихідних NovaPay-переказів. |
| `PORT` | Опційна | `3000` | Порт Express (Render задає автоматично). |
| `RENDER_EXTERNAL_URL` | Авто на Render | `https://your-service.onrender.com` | Автоматично реєструє Telegram Webhook на продакшені. |
| `MONO_TOKEN` | Лише `test-api.http` | `your-monobank-api-token` | Для ручних HTTP-запитів реєстрації webhook; код бота його не читає. |

</details>

<details>
<summary>☁️ <strong>Чек-лист деплою на Render + Supabase</strong></summary>

1. Створи БД у **Supabase** та застосуй міграції: `npx prisma migrate deploy`.
2. У **Render** підключи репозиторій (`Build Command: npm install`, `Start Command: npm start`) і додай змінні з таблиці вище.
3. Переконайся, що `TELEGRAM_WEBHOOK_SECRET` має довжину `≥ 32` символи — за наявності `RENDER_EXTERNAL_URL` бот сам зареєструє захищений Telegram Webhook.
4. У Monobank вкажи Webhook URL: `https://<your-render-host>/monobank/<MONO_SECRET>`.
5. Перевір `GET /ping` → `200 OK` і прожени тестові події через пісочницю (`X-Test-Mode: true`).

</details>

---

## 🧪 Тестування та пісочниця

Регресійний раннер працює повністю **офлайн** (без реальної БД та AI API) через ізольований `test-harness.js` і виводить компактну Vitest-подібну таблицю. У разі падіння тесту автоматично показує diff (`Очікув.` / `Отримано`), рядок файлу та перехоплені внутрішні логи бота.

```bash
node regression-test.js           # Компактна таблиця (72 тести · ~60ms)
node regression-test.js -v        # Детальний список усіх 72 перевірок
node stress-test.js --security-only
npx eslint index.js monthly-analytics.js monthly-ai.js fallback-ai.js regression-test.js test-harness.js
```

```text
🧪 Finance BOT — Regression Suite

  PASS  A) Введення сум                                  8/8     7ms
  PASS  B) Whitelist та Telegram webhook                 6/6     3ms
  PASS  C) Вебхук Monobank                             18/18    15ms
  PASS  D) Текстовий ввід                                6/6     9ms
  PASS  E) Режим «Уточнити»                              4/4     2ms
  PASS  F) Статистика / /setsavings / Decimal            3/3     1ms
  PASS  G) /ping                                         1/1     1ms
  PASS  H) Ядро v5 (Банки, NovaPay, Reply-to-Fix)      20/20    12ms
  PASS  I) Денний дашборд і місячний CFO-звіт            6/6     6ms

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅ ALL PASSED: 72/72 тестів (9 блоків) за 56ms
```

### Жива пісочниця (`test-api.http`)

Для перевірки на живому сервері (або `localhost`) без ризику для реального балансу потрібні **обидві умови одночасно**:
1. HTTP-заголовок `X-Test-Mode: true`
2. Ідентифікатор події `statementItem.id`, що починається з `test_`

Перевірити стан пісочниці можна командами `/test_stats` та `/test_report`, а повністю очистити — командою `/test_clean`.

---

<div align="center">
  <sub>Створено для щоденного контролю особистих фінансів — детермінована математика, захищений контур даних і швидкий AI там, де він справді потрібен.</sub>
</div>