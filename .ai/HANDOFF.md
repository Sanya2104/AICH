# HANDOFF — AICH

> Актуально на: 2026-12-25
> Последняя правка: регресс-тесты перенесены в `.test/` (в gitignore, два живых теста оставлены отслеживаемыми через исключения)
> Ветка: main

## 1. Что это за проект

AICH — десктопный AI-помощник для анализа и редактирования кода.
WebView2, Node.js 24+, ES-модули. Гибрид IDE + чат + агент с tool-ами.

## 2. Конвенции проекта

- Файлы присылаются целиком, без сокращений.
- Версии ассетов в `index.html`: `foo.css?v=N` — поднимать N при правке.
- **Шрифтовые иконки (Tabler, `.ti`)** — минимальный размер 16px:
  базовое правило `.ti { font-size: max(16px, 1em) }` в `tabler-icons.css`
  (крупные иконки вроде `.rail-icon` 19px сохраняют размер). Исключение —
  выпадающие списки (`.dd-btn / .dd-item / .dd-arrow / .dd-icon / .dd-label`):
  иконки 14px. Новые иконки не делать меньше 16px; контейнеры-кнопки —
  `display: inline-flex; align-items: center; line-height: 1` для ровного
  вертикального выравнивания иконки относительно текста.
- Критичные файлы AICH (перезапуск): `index.js`, `main.js`,
  `editor-codemirror.js`, `index.html`, `main.css`.
- **Временные тесты/скрипты — только в `.test/`** (папка игнорируется git'ом,
  кроме двух живых регресс-тестов: `smoke.mjs`, `native-tools-live.mjs`).
  Не плодить тестовые артефакты по корню и sources/.
- Стили агент-ответа — в конце `chat.css` / `themes.css`.
- Промпт агента — `sources/server/config.js` → `AGENT_SYSTEM_PROMPT`.
- `callAIWithFallback` ставит `setCooldown` при ошибке; `pingAllProviders` — нет.
- Светлая тема: `.action-result-pre`, `.agent-reasoning`,
  `.agent-card-status` — `background: transparent`.
- **AI-модели** — реестр `sources/ai-models/*.js` + `defineOpenAIModel`
  (`ai-compat.js`). По умолчанию `capabilities.streaming: true`.
- **Configurable-модели** — `freellmapi`, `ideSettings.providerConfigs`.
- **`buildAIPayload(extra)`** — общий payload (`core-helpers.js`).
- **`_makeAgentSavedContext`** (`agent-run.js`) — единый `savedContext`
  для агентских ответов.
- **Disabled-модели** — серым «(выкл)», некликабельны. Configurable
  без валидного конфига — скрыты.
- **Стриминг** — chat-режим: ask-ai (в т.ч. ask через `runChatRequest`,
  regenerate, analyze-selection, continueMessage), analyze-project\* финал.
  Условие: `stream:true && onDelta && provider.capabilities.streaming && !thinking`.
  При `thinking:true` — fallback на не-стрим. Агент — не стримится (JSON).
  Дельты через `onIpcProgress` → `onProgress(phase, msg)` в `ipcCall`.
  Формат: `{ contentDelta }` | `{ reasoningDelta }` | `{ reset: true }`.
- **«Печатающий» стриминг** — `STREAM_RENDER_INTERVAL_MS = 40` (тик),
  `STREAM_REVEAL_CHARS = 3` (символов за тик) — константы в начале
  `chat-render.js`. `msg._revealedLen` — счётчик показанных символов
  (сбрасывается на `reset` и в начале `regenerateMessage`). Помощники:
  `_revealedContent(m)` — режет `m.content` по `_revealedLen`;
  `_nextRevealLen(total, cur)` — шаг 3 / 6 / 12 / 25 в зависимости от
  отставания буфера (пороги 50 / 150 / 400 симв.). `send.js` /
  `chat-actions.js` читают константы через
  `typeof X === "number" ? X : default`. Финал (`replaceMessageAt` в
  `finally`) показывает полный `msg.content` — счётчик не мешает.
- **Без мигания** — `updatePendingLog` ищет `.turn-pending` (не
  `.chat-message.agent-turn.pending-turn` — такой комбинации нет),
  работает in-place. `regenerateMessage` в тике зовёт `updatePendingLog`,
  не `replaceMessageAt`. Курсор переиспользуется (`_attachCursor` +
  сохранение `savedCursor` перед `innerHTML = ...`) — Web Animations
  не перезапускается. `hljs.highlightElement` / `enhanceCodeBlocks` во
  время стриминга НЕ вызываются (один раз в `renderMessage` на финале);
  scroll `<pre>` сохраняется/восстанавливается.
- **Курсор стриминга** — `|` (палочка). Класс `.streaming-cursor` в
  `chat.css` (light: в `themes.css`), пульсация opacity — Web Animations
  API в `chat-render.js` (`_makeStreamingCursor`).
- **Reasoning-gate** — `reasoningDelta` копится ТОЛЬКО при `thinking=true`
  (в `send.js` и `chat-actions.js`). Сервер в `tryProviderStream` всё
  равно эмитит `reasoningDelta`, но `ipc.js` (makeStreamOnDelta)
  отфильтровывает его при `thinking=false` до отправки клиенту.
- **Самопроверка (`selftest.js`)** — реестр моделей берёт как
  `AI_MODELS` из `../ai-models/index.js` (не `AI_PROVIDERS` из
  `config.js`). `CORE_ACTIONS` импортируется из `ipc.js` (авто из
  `ipcHandlers.keys()`), ручной список удалён.
- **Тема между запусками** — `sources/server/theme-store.js`:
  `readSavedTheme(appRoot)`, `saveThemePreference(appRoot, theme)`,
  `injectThemeIntoHtml(html, themeName)`. Хранится в `.data/ui-theme.json`
  (`{ theme: "dark" | "light" }`). `index.html` отдаётся протоколом
  `app://` с инжектом `data-theme` в `<html>` до первой отрисовки —
  вспышки темы нет; inline-скрипта в `index.html` нет.
- **Сплэш и старт окна** — `window.js`: окно создаётся `visible:false`,
  `win.setTheme(Theme.Dark/Light)`; webview — `url:"about:blank"`, сразу
  `setBackgroundColor` и `setTheme`; окно показывается (`win.center()` →
  `win.show()`), затем `loadUrl("app://localhost/index.html?t=…")`.
  Splash — часть `index.html` (`<div id="splash">` сразу после `<body>`,
  стили в `sources/styles/splash.css`): `body.splash-active` ставится
  при парсинге HTML, `.app` уже чуть приглушён (`opacity: 0.88`, первая
  отрисовка без вспышки). `boot.js` в `finally` через
  `SPLASH_HIDE_DELAY_MS = 500` мс снимает `.splash-active` и вешает
  `.splash-hide` на `#splash`, через `SPLASH_FADE_MS + 60` мс
  (260 + 60 = 320) удаляет узел. `prefers-reduced-motion` отключает
  transition. Кэш WebView2 при старте НЕ чистится (протокол отдаёт
  `no-store`).
- **`createApp()`** возвращает `{ app, webview, appRoot }` (без `win`);
  `registerIpcHandlers(webview, appRoot)` — без `win`.
- **Заголовок/рамка Windows (DWM)** — `sources/server/dwm.js` на `koffi`
  (FFI, без PowerShell): `setTargetHwnd(hwnd)` (вызывается из `window.js`
  по `win.getNativeHandleAnyThread()`), `setTitleBarColor(r,g,b,br,bg,bb,dark)`.
  Атрибуты: 35 (`CAPTION_COLOR`), 34 (`BORDER_COLOR`), 20/19
  (`USE_IMMERSIVE_DARK_MODE`). Требуется `npm install` для `koffi`.
- **Синхронизация окна с темой** — `theme.js`: цвета читаются из CSS
  (`getComputedStyle(document.body).backgroundColor` и `.topbar`),
  один IPC `set-window-chrome` (`{ bg, titlebar, theme }`). Сервер
  (`ipc.js`) выставляет фон WebView2, сохраняет тему в `ui-theme.json`,
  вызывает `setTitleBarColor`.
- **Иконка** — `sources/server/icon.js`: `parseIco` только BMP 32bpp
  (PNG-embedded не поддерживается, высота BMP в ICO учтена).
- **Терминал (плагин)** — `sources/plugins/terminal/frontend/{section.html,index.js,terminal.css}`;
  `terminal.css` автономен. Кнопки: История, Копировать, Очистить.
  Панель истории `#terminalHistoryPanel`; клик — вставка в поле, `✕` —
  удалить, «Очистить всё» — всю историю; закрытие по клику вне и Esc.
  История — `localStorage` `aich.terminalHistory.v1` (до 100).
- **Режимы агента (`taskKind`)** — `_classifyTaskKind` в `agent-run.js`:
  `chat` / `ask` / `plan` / `agent`. `isQuestionTask = !isModifyTask` —
  для `ask`/`plan`/`chat` запись запрещена, «прогресс» = чтение и
  приближение к `done`, а не модификация.
- **Guard-функции агента** — `agent-run-guards.js`: `checkHardLimits`,
  `guardNoProgress` (детектор зацикливания на кэше: для question-задач
  при `cachedDuplicateReadsTotal >= 6` → стоп; до порога выдаётся пинок
  «ХВАТИТ ЧИТАТЬ, верни done»), `guardStepsWithoutWrite`,
  `guardTotalReads`, `guardIdleStreak` (для question-задач early-return
  `"ok"`), `guardRepeatedFragments` (порог `MAX_FRAGMENT_READS = 8` для
  всех задач, включая question), `guardLoopDetection`.
  `idleStreak` в `agent-run.js` для `read_file/list_dir/grep` не
  инкрементируется при `isQuestionTask`.
- **Детектор cached-чтения** — детект повторного чтения в ok-ветке
  `read_file` (`agent-run.js`): ключ фрагмента `${path}:${offset||0}`;
  если `ctx.fileReadCount[fragKey] >= 1` → инкремент
  `ctx.cachedDuplicateReadsTotal`. Не используется `execMeta.fromCache`
  (он `true` и для свежих фрагментов → ложные срабатывания) и не
  парсится текст предупреждения. До порога 6 модели выдаётся пинок;
  сброс счётчика — на write-действиях вместе с `fileReadCount`.
  Отдельно в error-ветке: `isDuplicateReadExec` по регекпу
  `/уже (был )?прочитан в этой (сессии|сеансе)/i` → `duplicateReadStreak`.
- **Vendor-бандл CodeMirror** — `sources/js/vendor/codemirror-bundle.js`
  собирается из `entry-codemirror.js` локальным esbuild:
  `npm run build:cm-bundle`. НЕ заменять готовым бандлом с CDN/esm.sh:
  такие сборки содержат ДУБЛИКАТЫ пакетов `@lezer/*` (разные экземпляры
  классов Tree/Buffer), из-за чего `instanceof` у markdown-парсера не
  совпадает с обходом ядра → краш highlight-плагина («Cannot read
  properties of undefined (reading 'some')») и подсветка перестаёт
  работать во ВСЕХ вкладках, пока открыт .md (баг 25.12.2026, чинился
  пересборкой через esbuild с дедупликацией). Новые импорты из
  `codemirror-bundle.js` добавлять и в entry-файл, и пересобирать.
  esbuild из devDependencies удалён — скрипт использует `npx -y esbuild`.
  Быстрая живая проверка после пересборки: открыть в приложении .html
  и .md рядом и убедиться, что подсветка работает в обеих вкладках.

## 3. Архитектура (кратко)

- `sources/server/` — backend: `fs.js`, `ai.js`, `ai-providers.js`,
  `ai-compat.js`, `agent.js`, `agent-tools.js`, `analysis.js`, `ipc.js`,
  `selftest.js`, `window.js`, `theme-store.js`, `icon.js`, `dwm.js`.
- `sources/ai-models/` — реестр: 14 файлов + `index.js`.
- `sources/js/` — frontend (vanilla): `core-*`, `editor*`, `chat*`,
  `agent*`, `sidebar`, `layout`, `shortcuts`, `ide-settings-*`, `theme.js`,
  `boot.js` (инициализация + скрытие splash).
- `sources/styles/` — CSS, в т.ч. `splash.css` (splash + переход splash → app).
- `sources/plugins/` — плагины (в т.ч. `terminal`).
- IPC: `window.ipcCall(action, payload, opts)` ↔ `ipc.js`.
- Агент: `agent-run.js` → `agent-ui.js` → `agent.js` → `agent-tools.js`.
  Guard-функции — `agent-run-guards.js`, очередь — `agent-run-queue.js`,
  контекст — `agent-context.js`.

## 4. Что сделано в этой ветке разработки

- [2026-12-26] **Реестр инструментов агента (tool-registry.js) — ядро, без плагина**
  (вторая итерация: модульность + умные инструменты как в Koda-плагине, но в ядре):

  - `sources/server/tool-registry.js` (НОВЫЙ): `registerTool({name, schema?, run?, validate?})`,
    `getToolSchemas()`, `dispatchAgentAction()`, `validateToolAction()`, `toolNames()` +
    хелперы `_toolSchema`/`_strProp`. Контракт инструмента единый; `validate` — проверка
    формы действия самим инструментом (вызывается из `validateActionShape` до общих
    проверок ядра; ядро про конкретные инструменты не знает).
  - `agent-tools.js`: switch-диспетчер `agentExecute` ЗАМЕНЁН на `dispatchAgentAction`;
    все 14 встроенных инструментов зарегистрированы в конце файла одной записью каждый
    (схемы переехали из `agent.js`). `plan`/`done` — схемы без `run` (обрабатывает
    фронтенд до agentExecute). Новый инструмент = одна запись registerTool, switch не
    правится.
  - `agent.js`: `AGENT_TOOL_SCHEMAS = getToolSchemas()` (лениво — нативные tools
    собираются при каждом agentStep); side-effect импорт `./agent-tools-smart.js`;
    `validateToolAction(action)` в `validateActionShape`; подсказки режимов ask/plan:
    «smart_read / smart_search / code_outline / grep / list_dir / find_files» (2 места).
  - `agent-tools-smart.js` (НОВЫЙ, ~770 строк): умные инструменты Token Saver —
    `smart_read` (формат «N|строка», `[unchanged]` по сигнатуре mtime:size —
    персистентно в `.data/token-saver-reads.json`, `[diff]` по памяти сессии, outline
    больших файлов >30K симв / >600 строк в auto-режиме, `mode=slice` со start/end);
    `code_outline` (символы по расширениям js/py/jvm/go/rust/cpp/css + СПЕЦИАЛЬНЫЙ
    smali-парсер `.class`/`.method`; для папки — карта файлов ≤150 записей);
    `smart_search` (≤60 совпадений, строки ≤200 симв, группировка по файлам,
    include/exclude-фильтры, кэш повторных запросов по отпечатку path:size:mtime →
    `[cached]`; ReDoS-предохранители как у grep); `token_stats` (накопительная сводка +
    журнал recent ≤30 в `.data/token-stats.json`, debounce-запись БЕЗ unref — иначе
    короткие процессы теряли flush). У каждого инструмента свой `validate`.
    Статистика savedChars — ОЦЕНОЧНАЯ модель «наивной» стоимости (не биллинг API).
  - `config.js`: секция «TOKEN SAVER — умные инструменты экономии токенов» в
    AGENT_SYSTEM_PROMPT (приоритет smart_read/code_outline/smart_search + token_stats)
    + 4 строки в списке ИНСТРУМЕНТЫ. Секция собрана из unicode-escapes (защита от
    порчи кодировки: первая версия патча дала mojibake из-за копипаста кириллицы из
    вывода терминала; config.js откатан git checkout и перепатчен чисто).
  - `agent-ui.js`: карточки действий smart_read/code_outline/smart_search/token_stats
    (иконки file-text/search/microscope, глаголы «action ✓»/«action …»); версия
    ассета в index.html поднята до v=29.
  - Проверки: `node --check` всех файлов; `npm test` 41/41; `npm run check` 12/12;
    живой прогон `.test/ts-live-core.mjs` (18 инструментов в реестре; unchanged/diff/
    outline/cached/include/stats/неизвестное действие/read_file-регресс) — ALL OK.
  - ask_cheap НЕ сделан осознанно — нужна политика выбора дешёвой модели (обсудить
    отдельно). UI-панель индикации экономии НЕ делалась (по решению пользователя —
    только расширение функционала инструментов).


- [2026-12-26] **Таблицы в ответе чата не вылезают за границы / без
  горизонтального скролла** (`sources/styles/chat.css`, `.chat-message.assistant
  .content table`). Причина: у `.inline-code` стоит `white-space: nowrap`, поэтому
  длинные кодовые вставки (`>20.0.0`, пути `sources/plugins/...`) раздували колонки
  и таблица шире `.chat-message` (`max-width:92%`) → горизонтальный скролл.
  Фикс: `table-layout: fixed; width:100%; max-width:100%` (колонки делят ширину
  контейнера) + `td/th { word-break: break-word; overflow-wrap: anywhere;
  vertical-align: top }` + переопределение `.content table .inline-code {
  white-space: normal; word-break: break-all }` (снимает nowrap только в таблицах,
  вне таблиц inline-code по-прежнему nowrap). Проверка: `npm run check` 12/12.
  **Урок:** `table-layout:fixed` требует `overflow-wrap:anywhere` на ячейках —
  иначе длинный nowrap-контент переполняет ячейку вместо переноса.

- [2026-12-26] **Кнопки «Копировать» и «Продолжить» для прерванных ответов**
  (отмена/таймаут анализа и ask). Что сделано:
  - `send.js`: при `!res.ok` в сообщение кладутся `partialResult` (частичный
    стримившийся текст) и `partialReasoning` — раньше частичный контент
    терялся вместе с сообщением.
  - `chat-render.js`: блок действийassistant'а больше не исключает `isError`;
    для ошибочных сообщений с `partialResult` или analyze-контекстом рисуются
    «Копировать» (копирует `partialResult`) и «⏵ Продолжить».
  - `chat-actions.js continueMessage()`: для `analyze-project*` — перезапуск
    через `runChatRequest` с исходным prompt + припиской «предыдущий запуск
    прерван, частично собрано: …» (обрезка 6000 симв.); для ошибочного ask без
    savedContext (старые сессии) — продолжение по последним 4000 символам
    частичного текста через `sendCustomMessage`.
  - Проверки: `node --check` OK, `npm test` 41/41, `npm run check` 12/12.

- [2026-12-26] **КОРЕНЬ «анализ подвисает, Стоп не работает»: `ReferenceError` в
  `finally` чата** (`sources/js/send.js`). `timeoutTimer` / `timeoutPoll` / `timedOut`
  были объявлены через `let` **внутри блока `try`**, а использовались в `finally` —
  у `let` своя область видимости блока, поэтому в `finally` их не было → исключение
  в самом конце КАЖДОГО запроса, до `setBusy(false)`. Итог: `busy` залипал `true`,
  ответ никогда не подставлялся в сообщение (оставалось «Выполняется…» / «Думаю… Ns»),
  а кнопка «Стоп» срабатывала «в никуда». **Исправление:** три объявления перенесены
  НАД `try`. Проверено: остальные `finally` в проекте (`agent-run.js`, `chat-actions.js`,
  `shortcuts.js`, `boot.js`, `selftest.js`, `plugin-registry.js`, `ipc.js`) используют
  переменные из внешней области — таких багов больше нет.
  **ПРАВИЛО:** в `try/catch/finally` каждый блок — отдельная область видимости для
  `let`/`const`; всё, что читается в `finally`, объявляется ДО `try`.
  См. также ниже — сопутствующие правки IPC-транкта.

- [2026-12-26] **Анализ («Быстрый»/«Полный») подвисал, кнопка «Стоп» не срабатывала** —
  исправлены четыре дефекта в тракте IPC:
  - `core-ipc.js`: `restartTimer()` начинался с `if (!timerId) return;` → **первичный
    таймер ipcCall никогда не создавался**, сброс по прогрессу был no-op. Итог: если
    сервер не отвечал, UI висел в `busy` бессрочно (никакого «IPC тайм-аут»).
    Убран ранний выход — таймер ставится всегда.
  - `core-ipc.js`: новый `window.ipcAbortPending()` — разрывает только `cancelable`
    ожидания (ask/analyze, помечаются в `send.js` и `chat-actions.js` через
    `cancelable: true`), plugin-задачи не трогает. `chat.js cancelAnalysis()` вызывает
    её ПЕРЕД `cancel-job` — раньше «Стоп» зависел от ответа сервера и при зависшем
    сервере ничего не делал.
  - `ipc.js makeStreamOnDelta()`: буферизация stream-дельт (пачка раз в 120 мс,
    `.flush()` в `finally` хендлеров). Раньше каждый чанк thinking-стрима = отдельный
    нативный `webview.evaluateScript`; на финальном ответе анализа с размышлением это
    забивало event loop и WebView.
  - `ipc.js reply()`: ошибка `evaluateScript`/`JSON.stringify` больше не теряется
    молча — пишется в лог и клиенту отправляется заглушка-ошибка (раньше ответ просто
    пропадал и UI ждал вечно). Плюс `send.js`: при `IPC тайм-аут` (resolve, не reject)
    теперь тоже вызывается `cancel-job` — иначе сервер жёг токены после ошибки.
  - **Диагностика**: новый `sources/server/server-log.js` → `.data/aich-server.log`
    (старт/итог `analyze-project*` с размерами answer/reasoning, сбои reply, ошибки
    хендлеров). Если анализ снова подвиснет — смотреть этот файл.
  - Проверки: `node --check` OK, `npm test` 41/41, `npm run check` 12/12.

- [2026-12-25] **Кнопка «Закрыть план» (✕) в хедере панели**:
  `agent-ui.js` — новый `.agent-plan-close` рядом со шевроном; логика
  доступности `turnIdle = !active && !planAwaitingApproval`: ✕ активен
  когда хода НЕТ (после done / отмены / restored-в-idle), во время хода
  приглушён и неактивен (tooltip объясняет). Клик вызывает новый
  `_hideAgentPlanPanel()` (скрывает блок + чистит planSteps/awaiting/
  collapsed). События done/stopped перерисовывают панель (активация ✕)
  и используют общий хелпер скрытия (автоскрытие 4с сохранено). CSS
  (`chat.css`): hover-фон, `.disabled` opacity .35, размер иконки 14px.
  Headless-тест расширен 6-м сценарием: idle→активен, шаг→disabled,
  done→активен+клик скрывает. УРОК теста: initial состояние после
  plan_restored — уже idle (никакого step не было), проверять disabled
  нужно на ЭМУЛИРОВАННОМ активном ходе (step + перерисовка).
  Версии: agent-ui v28, chat.css v54. Проверки: PANEL ALL OK (6),
  npm test OK, agent-live 2/2.

- [2026-12-25] **Текущее действие агента перенесено над форму ввода**:
  `#asbAction` («Ход действия» — путь/команда текущего действия) убран из
  нижнего статус-бара и поставлен в `.chat-controls` (строка «Агент: шаг
  N/M … 4с») ПРАВЕЕ, через новый класс `.chat-action-inline` (mono 11px,
  max-width 45%, ellipsis, `:empty { display:none }`). ID НЕ изменён —
  рендер `_renderAgentStatusBar` в agent-ui.js работает без правок.
  Версия: chat.css v53, index.html. Проверки: npm test OK, plan-panel ALL OK.

- [2026-12-25] **Свёрнутый хедер плана = текущий шаг**: при `planCollapsed`
  в хедере «План выполнения» показывается текст выполняемого шага
  (`▸ …`, accent-цвет, ellipsis по остатку ширины, полный текст в title).
  `agent-ui.js`: поиск running/auto/in_progress-шага в `_renderAgentPlan`,
  новый элемент `.agent-plan-current`; CSS (`chat.css`): ellipsis +
  `:not(.collapsed) display:none`. Headless-тест расширен (проверка
  presence/текста/title и что список шагов не теряется при сворачивании).
  Версии: agent-ui v27, chat.css v52. Проверки: PLAN ALL OK (5 сценариев),
  selftest 12/12, npm test OK, agent-live 2/2. Живой вид подтверждён
  пользователем скриншотами (ожидание подтверждения / прогресс / свёрнутый).

- [2026-12-25] **Панель плана с прогрессом выполнения (сворачиваемая)**:
  - Панель `#agentPlanBlock` больше НЕ скрывается после одобрения плана —
    остаётся как индикатор прогресса до done (+4с скрытие как прежде).
  - Хедер панели кликабельный: «План выполнения» / «План — ожидает
    подтверждения» + счётчик «X/N» (done+error / всего) + шеврон; клик
    сворачивает/разворачивает список (класс `.collapsed` на блоке, CSS
    `chat.css`: `.agent-plan-block.collapsed .agent-plan-list/-actions
    {display:none}`, шеврон rotate(-90°)). Кнопки «Принять/Отклонить»
    рендерятся ТОЛЬКО при `AGENT_PANEL_STATE.planAwaitingApproval`.
  - Новые поля состояния (`agent-ui.js`): `planAwaitingApproval`,
    `planCollapsed`. Новые события: `plan_update` (перерисовка шагов),
    `plan_restored` (план из resume-стейта без кнопок). В `plan_approved`
    вызывается `_renderAgentPlan()` (иначе кнопки оставались бы). При
    жёстком `stopped` awaiting сбрасывается и панель перерисовывается
    read-only.
  - Прогресс шагов ведёт модель через поле `"plan_step"` (0-based индекс
    текущего шага): инструкция добавлена в AGENT_SYSTEM_PROMPT
    (`config.js`, правило 7) и в history-сообщения «✅ План подтверждён…»
    (`agent-run.js`, обе ветки). `validateActionShape` (agent.js)
    нормализует plan_step: целое ≥0 остаётся, невалидное молча дропается
    (косметика не роняет ход). В `agent-run.js`: перед выполнением каждого
    разрешённого действия шаг N→running, все i<N (кроме error)→done, эмит
    `plan_update`; в ветке done все未完成 шаги→done + `plan_update`.
    При resume хода с планом эмитится `plan_restored`.
  - ⚠ Для нативных tool-моделей (AIAI.BY) схема `plan_step` в
    AGENT_TOOL_SCHEMAS НЕ добавлена (OpenAI лишние поля не отвергает);
    если провайдер со strict-схемами будет — добавить property туда.
  - Проверки: node --check OK; npm test (selftest) OK; юнит-тесты
    validateActionShape +2 (нормализация/дроп plan_step) — файл 40/40;
    НОВЫЙ headless-тест `.test/plan-panel.test.mjs` (jsdom + vm):
    plan→кнопки+счётчик 0/3, approved→панель без кнопок видима,
    update→1/3+running, клик хедера сворачивает/разворачивает,
    restored→без кнопок — ALL OK. Версии: chat.css v51, agent-ui v26,
    agent-run v46. На устройстве не проверено.

- [2026-12-25] **Top-фичи «боевого» ИИ-раздела, итерация 2** (из списка кандидатов
  предыдущего пункта; изменения в рабочем дереве БЕЗ коммита):
  - **Авто-продолжение ответа при `finish_reason=length`**:
    - Сервер (`sources/server/ai.js` → `tryProviderStream`): если у onDeltacall'ера
      `.length >= 2`, при chunk'е с `finish_reason:"length"` эмитится meta-вызов
      `onDelta(null, {finishReason, model})` — сигнал «оборвано» уходит клиенту
      сразу, не дожидаясь конца стрима.
    - `sources/server/ipc.js` (ask-ai): обёртка onDelta `(delta, meta)` ловит
      meta.finishReason==="length" → `ctx.progress("truncated", {})`. ВАЖНО:
      раньше обёртка проверяла `delta.finishReason` ( delta всегда одно-аргументный
      вызов из tryProviderStream для контента) — сигнал НЕ доходил; исправлено на
      второй аргумент meta.
    - `sources/js/core-ipc.js`: фаза `"truncated"` маршрутизируется в кастомный
      onProgress вызова; если обработчика нет (regenerate и т.п.) — показывается
      заметка «⚠ Ответ обрезан.» в progressLog.
    - `sources/js/send.js` (`runChatRequest`): цикл авто-продолжения — после
      «truncated» дёргает следующий ask-ai с prompt «Продолжи С МЕСТА ОБРЫВА…» +
      хвост предыдущего ответа (~600 симв.), continuation доклеивается к ТОМУ ЖЕ
      сообщению (`assistantMsg.content += ...`), до `AUTO_CONTINUE_MAX_ROUNDS = 3`
      раундов. История continuation-запроса пустая (`messages: []`) — ответ уже
      в assistantMsg, дублей нет. Работает только для mode === "ask".
  - **Ввод во время ask-стрима** (`sources/js/chat.js` setBusy): поле ввода и
    кнопка больше НЕ блокируются при busy (раньше `allowInput = !isBusy || agentRunning`).
    Отправка при busy без агента: явная подсказка «Дождитесь завершения текущего
    ответа…» в projectProgressEl (раньше сообщение молча терялось). Очередь
    agentMessageQueue работает как прежде (agentRunning).
  - **Prompt «Возобновить ход?» после перезапуска** (`sources/js/core-storage.js`
    restoreSession, конец метода): если найден resumable agentRunState
    (`findResumableAgentState()`), добавляется сообщение-подсказка «⏸ Обнаружен
    прерванный ход агента…» и в поле ввода ставится «продолжи» — пользователю
    остаётся нажать Enter (send.js CONTINUE_RE подхватит и вызовет runAgent с
    resume-стейтом). Раньше in_progress-стейт молча оставался в истории.
  - **Индикатор полного размера контекста** (`sources/js/editor.js`
    updateTokenCounter): к вводу+вложениям прибавляется история чата тем же
    критерием среза, что в buildHistoryMessages (20 сообщений / 60К симв.,
    условие «chars > MAX && i > baseStart»), порог warn/danger считается по
    суммарному contextTotal. Счётчик показывает ~N токенов РЕАЛЬНОГО запроса.
  - **buildHistoryMessages**: финальный критерий среза «chars > MAX_HISTORY_CHARS
    && i > baseStart» (старое «chars+len > MAX && cut < length» давало cut=length
    — срез никогда не срабатывал; проверено юнит-симом на 3 сценариях).
  - Проверки: node --check всех файлов OK; `npm test` 41/41; `npm run check` 12/12;
    `.test/agent-live.test.js` 2/2; НОВЫЙ E2E `.test/truncated-e2e.mjs` (фейковый
    SSE-сервер с finish_reason=length): контент склеен, meta-сигнал пойман —
    E2E OK. Урок тестирования: askAI(prompt, code, filePath, signal,
    preferredProvider, options) — пропуск preferredProvider смещает options
    в preferredProvider (тихий провал disabledProviders → тест флакал в сеть).

- [2026-12-25] **Аудит ИИ-раздела + исправления «боевой надёжности»** (два параллельных
  аудита серверного и клиентского слоя; изменения в рабочем дереве БЕЗ коммита):
  - **IPC idle-таймаут** (`sources/js/core-ipc.js`): таймер `ipcCall` теперь СБРАСЫВАЕТСЯ
    на любом прогрессе по вызову (`restartTimer` в `onIpcProgress`). Раньше абсолютные
    120 с убивали любые стримы длиннее 2 минут (сервер разрешает до 15 мин) и полный
    анализ (30 мин): клиент получал «IPC тайм-аут», сервер продолжал жечь токены,
    финальный ответ отбрасывался. Текст ошибки изменён: «IPC тайм-аут (Nмс без прогресса)».
  - **send.js**: в оба `ipcCall` передан `timeout: getModeTimeoutMs(mode)` (ask 120с,
    analyze-project 5 мин, analyze-project-full 30 мин — idle-семантика). При таймауте
    отмена идёт через новый `cancel-job` по kind (ask→["ask"], analyze→["analysis"]),
    т.к. старый `cancel-analysis` ask-задачи НЕ трогал.
  - **Новый IPC `cancel-job`** (`sources/server/ipc.js`): abort задач по kind'ам
    (payload.kinds; по умолчанию analysis+ask+agent). Plugin-задачи не затрагиваются.
    `cancel-analysis` оставлен без изменений (совместимость).
  - **chat.js `cancelAnalysis`**: кнопка «Отмена» теперь гасит и ask-запросы
    (`cancel-job {kinds:["analysis","ask"]}`), раньше крутился до конца.
  - **agent-run.js `stopAgent()`**: (1) резолвит все pending-карточки подтверждения
    значением false — раньше при стопе во время ожидания «Разрешить/Отклонить» цикл
    агента вечно висел на `await showActionCard`, busy залипал; (2) вызывает
    `cancel-job {kinds:["agent"]}` — in-flight `agent-step` обрывается на сервере,
    стоп больше не ждёт окончания запроса к провайдеру (до 300 с).
  - **Sandbox агент**: регекс абсолютных дисков `/^[A-Za-z]:[\\/]/` → `/^[A-Za-z]:/`
    — закрыл drive-relative пути вида «C:foo» (резолвятся относительно CWD вне проекта).
  - **ai-providers.js `requestUrl`**: в результат добавлены `headers` провайдера.
  - **ai.js**: (1) Новый `parseRetryAfterMs(headers)` (секунды или HTTP-дата, cap 15 мин);
    при 429/402 cooldown = max(provider.cooldownMs, Retry-After) — не долбим в бан;
    (2) `extractThinking` обрабатывает ВСЕ блоки `<thinking>` (matchAll + replaceAll),
    reasoning склеивается — раньше хвостовые блоки оставались в answer;
    (3) бюджет истории в `askAI` H_BUDGET 2000 → 8000 симв.;
    (4) `summarizeChat` прогоняет историю через `truncateByChars(MAX_TOTAL_CONTEXT_CHARS)`
    ДО отправки (раньше длинный диалог ловил 413 постфактум).
  - **core-helpers.js `buildHistoryMessages`**: хвостовой срез по бюджету
    `MAX_HISTORY_CHARS = 60_000` (старые сообщения дропаются первыми, последнее всегда
    включается) + прежняя граница turn-групп. Длинная история с файлами больше не
    упирается в лимиты провайдеров.
  - **providers-list**: отдаёт `model` и `capabilities` {streaming, thinking, tools} —
    фронту доступна информация о возможностях моделей.
  - **config.js**: удалён мёртвый `AI_EMERGENCY_MIN_PER_MSG`.
  - Проверки: node --check всех 9 файлов OK; `npm test` 41/41; `npm run check` 12/12;
    `.test/agent-live.test.js` 2/2; живая проверка extractThinking (множественные блоки)
    и parseRetryAfterMs (сек/дата/cap/пусто) — ALL OK.
  - НАЙДЕНО АУДИТОМ, НЕ ИСПРАВЛЕНО (кандидаты на следующие итерации): авто-продолжение
    ответа при finish_reason=length; буферизованный стрим при thinking:true (§5 TODO);
    agent-step fixed 300с таймаут без idle-reset; allowInput во время ask-стрима
    (очередь как в агент-режиме); квота localStorage сессий (silent loss fullText/
    agentRunState при >4 МБ); API-ключи в localStorage открытым текстом; prompt
    «Возобновить ход?» при восстановлении resumable agentRunState; pingAllProviders
    без ограничения параллелизма (расход токенов платных провайдеров); дублирование
    контента в continueMessage; индикатор «Контекст: ~N токенов»; подозрительные модели
    реестра model:"default" (ch-at/vireonix/llm7-default) — прогнать providers-ping.

- [2026-12-25] **Полный аудит проекта + массовое исправление багов** (34 файла,
  изменения в рабочем дереве БЕЗ коммита — закоммитить только по команде):
  - Сервер (`sources/server/*`): `config.js` — RUN_SHELL_BLOCKED_RE теперь
    блокирует `rd`/`rmdir` с флагами в любом порядке (`rd /s /q C:\` и т.п.,
    проверено живым прогоном регулярки); `fs.js` — resolveInsideRoot при
    несуществующей цели поднимается до первого существующего предка и проверяет
    его realpath (закрыт path traversal через junction; проверено реальным
    symlink'ом), checkHtmlBalance лимит 200→5000 + честный note; `ipc.js` —
    cancel-analysis отменяет только job'ы kind:"analysis" (kind добавлен всем
    созданиям job), stopOsThemeWatcher вызывается в close-app/restart-app,
    --selftest фильтруется из argv перезапуска; `ai.js` — история диалога
    сохраняется в обеих ветках askAI (files/no-files), жёсткий лимит стрима
    HARD_STREAM_LIMIT_MS=15мин → fallback на следующий провайдер, гонка
    activeProviderId через счётчик конкурентных вызовов, canStream исключает
    tools, 413-retry использует provider.maxTokens; `ai-providers.js` —
    requestUrlStream получил параметр hardLimitMs; `agent.js` — однопроходный
    unescapeJsonString() вместо последовательных replace; `agent-tools.js` —
    усилен ReDoS-guard grep, симлинки файлов/каталогов сканируются (realpath +
    visitedDirs), убрана дедупликация снапшотов _recordSnapshot, doRecallFile
    защищён от null-stat; `window.js` — app:// deny для сегментов startsWith
    ".env"; `theme-store.js` — атомарная запись темы (tmp+rename);
    `plugin-registry.js`(server) — повторная инициализация после сбоя,
    manifest.dirName; `selftest.js` — checkPlugins использует dirName;
    `watcher.js` — удалён мёртвый getWatcherRoot.
  - Фронтенд (`sources/js/*`, плагины): git-плагин — gitLoading сбрасывается в
    finally всегда (дедлок при смене проекта устранён); `send.js` — idle-таймаут
    сбрасывается на стрим-дельтах; `editor.js` — контент снимается до await,
    dirty сбрасывается по ссылке вкладки; `chat.js` — отмена вызывает stopAgent();
    `core-storage.js` — симметричный restore thinkMode, мёртвая ветка chatHistory
    удалена; `ide-settings-core.js` — убран принудительный showReasoning=true;
    `editor-tabs.js` — closeTab принимает объект вкладки (устойчив к сдвигу
    массива); logcat — innerHTML статуса; `plugin-registry.js`(js) — reloadPlugin
    сбрасывает guard-флаги и переактивирует секцию; search/npm-scripts — защита
    от гонок (generation-key / inFlight-флаг); `actions.js` — внешние табы
    сохраняются через save-absolute-file; `file-ops.js` — remap AttachmentPaths
    при rename/cut (+ восстановлена строка oldName, прерванная правкой);
    `agent-run.js` — sandbox блокирует относительные выходы ../, статус ошибки
    инструмента "error"; busy-гейты в deleteSession/clearChat; palette — hover
    без ре-рендера; chat-render — updatePendingLog по data-pending-id; sidebar —
    нет «NaN KB». Удалён мёртвый код: isRefusalMessage, hasPendingQueuedMessages,
    pauseAgent/resumePausedAgent, pluginCtx(id), дубль getDisabledProvidersArray.
  - `index.html` — подняты ?v=N у 17 изменённых скриптов.
  - Проверки: node --check всех файлов OK; npm run check 12/12; npm test 41/41;
    smoke-тест revert и native-tools-live — ALL OK; headless smoke импорт 16/16
    серверных модулей.
- [2026-12-25] **Регресс-тесты перенесены `_reverttest/` → `.test/`** (git mv,
  история сохранена). `.test/*` добавлен в .gitignore с исключениями для двух
  живых тестов (`!.test/smoke.mjs`, `!.test/native-tools-live.mjs`) — новые
  временные тесты класть туда, они игнорятся автоматически. Запуск:
  `node .test/smoke.mjs`, `node .test/native-tools-live.mjs`.

- [2026-12-25] **Нативный tool-calling агента** (`capabilities.tools:
  "native" | "json"`):
  - `sources/server/ai-compat.js`: `buildOpenAIRequest` принимает `tools`
    (OpenAI function-схемы, добавляются в тело, если непусты);
    `parseOpenAIResponse` возвращает `toolCalls` из `msg.tool_calls`
    (id/name/args); `defineOpenAIModel` прокидывает tools в buildRequest.
  - `sources/server/ai.js`: `callAIWithFallback` принимает `options.tools`;
    `useTools` гейтится на `provider.capabilities?.tools === "native"`
    (иначе — прежний JSON-текст); tools передаются во все ветки buildRequest
    (стрим/повтор-без-стрима/413-retry); в разборе ответа — ранний return
    при `toolCalls.length` без content (иначе «пустой ответ» → cooldown →
    fallback на JSON-модель, что и есть встроенный fallback нативного
    режима). Стриминг tool_calls не парсится (tool_calls=[] в стриме) —
    агент и так не стримится.
  - `sources/server/agent.js`: `AGENT_TOOL_SCHEMAS` — 14 OpenAI-схем
    (read_file…done, аргументы зеркалят validateActionShape); в
    `agentStep` — вычисление `nativeTools` по preferredProvider ДО
    system prompt; в нативном режиме system prompt дополняется
    подсказкой «формат задаёт секция tools, JSON-текст не пиши»;
    ответ с `toolCalls` → action из первого tool_call + validateActionShape;
    `_trimNativeHistory` (экспорт для тестов) — тримминг, не рвущий пары
    assistant.tool_calls ↔ role:tool; возвращаемые поля: `toolCalls`,
    `native`.
  - `sources/js/agent-run.js`: `ctx.nativeTools` — флаг хода; после
    успешного exec история пишется в OpenAI-протоколе
    (`assistant{content,tool_calls}` + `tool{tool_call_id,content}` на
    каждый вызов) вместо `user «РЕЗУЛЬТАТ …»`; при native-ответе без
    tool_calls (модель ушла в JSON-текст) — automatic fallback на прежний
    путь. Карточки действий/подтверждения/sandbox/критичные файлы —
    без изменений (toolAction один и тот же).
  - `sources/js/utils.js`: `trimHistory` пропускает нативные сообщения
    (role:tool / assistant.tool_calls) без обрезки и не считает в лимите.
  - Тесты: +9 в `tests.test.js` (tools в теле запроса, parse tool_calls,
    схемы покрывают все действия, _trimNativeHistory: пары не рвутся,
    хвост не начинается с сиротского tool) — всего 36/36.
  - ⚠ Для включения нужно: (1) выбрать preferredProvider с
    `capabilities.tools === "native"` в его файле `sources/ai-models/*`
    (сейчас ни одна модель флаг не объявляет → поведение по умолчанию
    прежнее, JSON); (2) живой тест с реальной моделью (adb не нужен, но
    прогон агента вручную — да).
  - **ФИКС (живой тест):** реальные провайдеры шлют `reasoning` ВМЕСТЕ с
    `tool_calls` (content пуст). Ранний возврат в `ai.js` был
    обусловлен `!nativeReasoning` → ответ с tool_calls+reasoning уходил
    в обычный путь и съедался как «пустой ответ». Условие упрощено до
    `toolCalls.length` (tool_calls важнее content/reasoning — семантика
    OpenAI). Проверено ЖИВЫМ тестом на реальном AIAI.BY (qwen4-35b-a3b,
    ключ пользователя): модель вернула `read_file` через нативные
    tool_calls, конвейер `agentStep` отработал полностью (native=true,
    action разобран).     Ключ в репозиторий не клался (временный файл
    удалён). Регресс-тест конвейера (без сети): `.test/
    native-tools-live.mjs` (фейковый OpenAI-сервер, 14 проверок).
    одноразовые live-диагностики (real-aiai-live.mjs, diag-aiai.mjs,
    list-models-check.mjs) удалены как отладочный мусор.
  - **AIAI.BY флаговнут**: `capabilities: { tools: "native" }` в
    `sources/ai-models/aiai-by.js`. qwen4-35b-a3b подтвердил поддержку
    tools живым тестом. Остальные модели — прежний JSON-путь.

- [2026-12-25] **Выбор модели AIAI.BY выпадающим списком + свои модели
  из UI** (Настройки → ИИ):
  - `sources/ai-models/aiai-by.js`: поле `model` переведено на
    `type: "select"` с пресетами (qwen4-35b-a3b, deepseek-v4,
    deepseek-v4-pro, gpt-6-luna, claude-sonnet-5.5), `allowCustom: true`,
    `fetchModels: true`.
  - `sources/js/ide-settings-ui.js` (`_makeModelConfigPanel`): ветка
    `type: "select"` — `<select class="ide-provider-select">`
    (текущее значение + пресеты + `customModels` из конфига провайдера),
    кнопка «＋» (showPrompt → id в `customModels` + выбор), кнопка «⟳»
    (IPC `ai-list-models` → merge в `customModels` + rebuild списка).
    Сохранение через `saveIdeSettings` + `applyProviderVisibility` +
    `refreshProvidersStatus` (как у текстовых полей).
  - `sources/server/ipc.js`: новый экшен `ai-list-models` —
    `applyConfig(cfg)` → endpoint `/chat/completions` → `/models`,
    fetch с Bearer, таймаут 15с, возврат `{models:[ids]}`. Живая проверка
    на реальном AIAI.BY: 531 модель, qwen4-35b и deepseek-v4 присутствуют.
  - `sources/styles/settings.css`: `.ide-settings-mini-btn` (28×28,
    иконка 16px) поверх `.ide-settings-inline-btn`.
  - Версии: settings.css v10, ide-settings-ui v12. Тесты 36/36.
  - Механика: свои модели хранятся в `providerConfigs.aiai.customModels`
    (localStorage `aich.ideSettings.v1`); пресеты — в коде модели.
    Кнопка «⟳» подмешивает весь серверный список в customModels.
  - **Расширено на все configurable-провайдеры с полем model**:
    `claudexia.js` (пресеты claude-sonnet-5 / claude-opus-5-5 /
    gpt-6-luna) и `freellmapi.js` (пресет openrouter/free) — оба
    OpenAI-совместимые шлюзы, `allowCustom` + `fetchModels` включены,
    `ai-list-models` для них работает через тот же applyConfig →
    /models. Тесты 36/36.
  - **Фикс: выпадающий список не выходит за окно** (нативный `<select>`
    рисует попап средствами ОС — его нельзя обрезать CSS, при 500+
    моделей список вылезал за окно). Замена на КАСТОМНЫЙ дропдаун:
    кнопка `.ide-model-select-btn` + popup `.ide-model-select-popup`
    (`position:fixed`, `max-height:260px`, `overflow-y:auto`). Позиция
    попапа считается по `getBoundingClientRect` кнопки с жёстким клампингом
    к вьюпорту (открывается вверх если снизу нет места, left/top не выходят
    за margin 8px) → физически не может выйти за окно и не обрезается
    предками с overflow. Закрытие: клик вне / Esc; при scroll/resize
    попап перемещается к кнопки (и закрывается, если кнопка ушла из вида).
    Слушатели регистрируются в реестр `_ideSettingsCleanups` (модульный
    массив), который вызывается в `renderIdeSettingsContent` перед
    `innerHTML=""` — защита от утечек при перерисовке. Версии:
    settings.css v11, ide-settings-ui v13.
  - **КОРЕНЬ бага «попап съехал» (2-я итерация)**: popup лежал ВНУТРИ
    `.ide-settings-content`, а у него `backdrop-filter: blur(...)` —
    backdrop-filter (как и transform/filter) делает элемент НАЧАЛЬНОЙ
    ТОЧКОЙ КООРДИНАТ для `position:fixed` потомков, поэтому
    viewport-координаты из getBoundingClientRect применялись в системе
    координат панели → сдвиг и выход за панель. ФИКС: popup
    ПРИКЛАДЫВАЕТСЯ К `document.body` (у body transform/filter нет),
    cleanup удаляет его из body при перерисовке настроек. ПРАВИЛО:
    любой fixed-попап в AICH рендерить в body, никогда внутри
    .ide-settings-content / .dialog-content / других элементов с
    backdrop-filter или transform.
  - **Стеклянный стиль списка моделей** (3-я итерация, по скриншоту
    пользователя): popup `.ide-model-select-popup` переведён на проектный
    стиль попапов — `--bg-popover` + `backdrop-filter: blur(--glass-blur)
    saturate(1.6)` + `--glass-border` + `--glass-shadow` + `--r-lg` (как
    палитра/dd-списки). Элементы: hover → `--bg-hover`/`--text-strong`,
    selected → `--accent-soft`/`--accent` (эталон `.dd-item`). Кнопка
    `.ide-model-select-btn` — в стиле `.dd-btn` (height 28px, hover как
    у dd-кнопок). Версия: settings.css v12.
  - **Индикатор «выпадающий список»** на кнопке модели: шеврон
    `<i class="ti ti-chevron-down">` (14px — исключение для dd-списков
    по конвенции tabler-icons.css), кнопка разбита на
    `.ide-model-select-btn-label` (ellipsis) + шеврон. Версии:
    settings.css v13, ide-settings-ui v14.
  - **Единый стиль со всеми дропдаунами проекта** (4-я итерация).
    Инвентаризация: эталон — компонент `.dd` (chat.css): `.dd-btn`
    (28px, --r-full, hover), `.dd-arrow` (12px, --text-faint, поворот
    180° при aria-expanded=true), `.dd-menu` (стекло --bg-popover +
    blur+saturate(1.6), --glass-border/--r-md/--glass-shadow, padding
    --sp-1, gap 2px), `.dd-item` (7px --sp-3, 12px --font-ui, --r-sm,
    hover --bg-hover/--text-strong, selected --accent-soft/--accent).
    Используют: accessSelect/reasoningSelect/modelSelect (index.html),
    logcat (плагин), палитра (.palette-item — тот же стек). Единственный
    выбившийся — дропдаун модели в настройках. Приведён к .dd
    один-в-один: кнопка = .dd-btn (остались только min/max-width и
    --font-mono для ID моделей), стрелка = span.dd-arrow с тем же
    <i class="ti ti-chevron-down"> (поворот через
    .ide-model-select-btn[aria-expanded=true] .dd-arrow), элементы =
    button.dd-item.ide-model-select-item (hover/selected из chat.css
    автоматически), попап = стиль .dd-menu + фиксированное позиционирование
    в body и max-height 260px со скроллом (список до 500+ моделей не
    может быть absolute внутри панели — см. баг с backdrop-filter выше).
    makeSelectRow (мёртвый код, 0 вызовов) НЕ тронут — вне задачи.
    Версии: settings.css v14, ide-settings-ui v15.
  - **Фикс «подвисающего» попапа + отступы** (5-я итерация, по скриншоту).
    КОРЕНЬ бага: у `.ide-model-select-popup` author-правило `display:flex`
    ПЕРЕБИВАЕТ UA-правило `[hidden]{display:none}` — попап НИКОГДА не
    скрывался после клика (visel на экране при смене раздела и т.д.).
    ФИКС 1: `.ide-model-select-popup[hidden] { display:none !important; }`.
    ФИКС 2 (подстраховка): хук `switchSection` при уходе из раздела
    settings прогоняет `_ideSettingsCleanups` ( удаляет попапы из body +
    слушатели); при возврате ensureIdeSettingsRendered перерисовывает
    контент заново. ФИКС 3: отступы элементов — явные `padding: 8px 12px;
    line-height: 1.3` на `.ide-model-select-item` (перекрывают дефолтные
    7px/8px у .dd-item — было «ужато»). Версии: settings.css v15,
    ide-settings-ui v16. ПРАВИЛО: любой popup с author display:flex +
    атрибут hidden обязан иметь `[hidden]{display:none!important}`.
  - **Самодостаточные стили элементов списка** (6-я итерация, по
    скриншоту «слипло»): элементы дропдауна модели БОЛЬШЕ не зависят от
    `.dd-item` из chat.css (убран класс dd-item; раньше hover/selected/
    padding брались из чужого файла — каскад между файлами оказался
    ненадёжен). Теперь `.ide-model-select-item` в settings.css описан
    полностью: display flex, padding 8px 12px, 12px --font-ui,
    line-height 1.3, radius --r-sm, hover --bg-hover/--text-strong,
    selected --accent-soft/--accent. Попап: padding --sp-2, max-height
    280px. Версии: settings.css v16, ide-settings-ui v17. ВАЖНО:
    window.js createApp() «без сброса кэша» — если стили не меняются
    после перезапуска, делать жёсткий Ctrl+Shift+R (WebView2 кеш).
  - **Инлайн-стили дропдауна моделей** (7-я итерация, «всё так же» после
    CSS-правок): сервер app:// уже отдаёт `Cache-Control: no-store`
    (window.js:124) — кеш НЕ причина; стили из settings.css почему-то
    не применялись к элементам (причина не установлена). ФИКС: критичные
    стили попапа и элементов перенесены в INLINE style.cssText (JS,
    ide-settings-ui.js rebuild()) — максимальный приоритет, любой
    внешний CSS/каскад их не перебьёт. Цвета — через var(--text-main),
    var(--accent-soft) и т.д. (работают в обеих темах); hover/selected
    переключаются в onmouseenter/onmouseleave. Скрытие попапа по-прежнему
    через CSS `.ide-model-select-popup[hidden]{display:none!important}`
    (author !important сильнее инлайн-стиля). Версия: ide-settings-ui
    v18. ПРАВИЛО: если стили компонента «не применяются» и причина
    неизвестна — переносить в inline style (всегда wins над author CSS).
  - **Cache-buster сессии для ассетов** (8-я итерация, корень проблемы
    «правки не применяются»). ДИАГНОЗ: index.html грузится с
    `?t=Date.now()` (window.js loadUrl), но ВСЕ ассеты внутри — со
    статичными `?v=N`; WebView2 держит кеш на `ide-settings-ui.js?v=17`
    и т.п., поэтому новый index.html всё равно тянул кешированный
    СТАРЫЙ скрипт/стиль — правки «то применялись, то нет» (inline-стили
    дропдауна не появились именно поэтому). ФИКС (window.js):
    `ASSET_SESSION_TOKEN = Date.now().toString(36)` + `bustAssetVersions()`
    — при раздаче index.html все `?v=N` подменяются на свежий токен
    сессии → каждый стартовый URL ассета уникален → кеш невозможен.
    Проверено regex-тестом (node -e): ?v=18/?v=16 → ?v=<token>.
    ПРАВИЛО НА БУДУЩЕЕ: статичные ?v=N в index.html больше НЕ поднимать
    вручную для обхода кеша — токен сессии делает это автоматически
    (ручные версии остаются как семантическая история изменений).
  - **ОТКАТ дропдауна моделей к состоянию «после прозрачности»**
    (9-я итерация, по требованию пользователя). Пользователь просил
    вернуть вид списка к тому, что ему понравилось после фиксации
    «прозрачность как в других выпадающих списках» — все последующие
    итерации (шеврон/dd-стиль/инлайн-стили/самодостаточные CSS) откачены:
    - JS (ide-settings-ui.js): кнопка — обычный button с textContent
      (без span dd-label/dd-arrow); попап — без inline cssText;
      элементы списка — div.ide-model-select-item (без инлайн-стилей,
      без onmouseenter/leave). Сохранены: popup в body + fixed-
      позиционирование с клампингом, закрытие по клику вне/Esc,
      перемещение при scroll/resize, реестр _ideSettingsCleanups.
    - CSS (settings.css): кнопка — простой стиль (r-sm, 30px, mono);
      попап — стекло --bg-popover + blur saturate(1.6) + --glass-border
      + --r-lg + --glass-shadow, padding 4px 0, max-height 260px;
      элементы — padding 6px 12px mono, hover --bg-hover, selected
      --accent-soft/--text-strong. Удалены правила .dd-label/.dd-arrow
      и [hidden]!important (display:flex у попапа больше нет — hidden
      работает через UA-правило).
    - Сохранены НЕ видимые в UI фиксы (решение принято осознанно):
      cache-buster сессии в window.js и cleanup при уходе из раздела
      settings в хуке switchSection (не меняют вид, но защищают от
      зависшего попапа при смене раздела).
    - Версии: settings.css v17, ide-settings-ui v19. Тесты 36/36.
  - **Шеврон-индикатор на кнопке модели** (10-я итерация, по просьбе
    пользователя после отката): минимальное добавление к «нормальному»
    состоянию — кнопка стала flex-контейнером (label + шеврон), остальной
    стиль не тронут. JS: btnLabel span.ide-model-select-btn-label +
    btnArrow i.ti.ti-chevron-down (renderBtn пишет в label). CSS:
    .ide-model-select-btn display flex/gap 6px; label — flex 1 1 auto +
    .ti — 14px (исключение для dd-списков по конвенции),
    opacity 0.65. Версии: settings.css v18, ide-settings-ui v20.
  - **Фикс «модели не выбираются»** (11-я итерация). Корень: обработчик
    закрытия «клик вне» был повешен на **mousedown** и проверял только
    `wrap.contains(target)`. Элементы списка живут в popup (прикреплён к
    body), а не в wrap → при mousedown по элементу contains=false →
    closePopup() убивал попап ДО того, как элемент успевал получить свой
    click → item.onclick не срабатывал (выбор не применялся). ФИКС:
    (1) закрытие переведено с mousedown на **click**-фазу; (2) проверка
    «вне» теперь `inDropdown(node)= wrap.contains(node) ||
    popup.contains(node)` — элементы popup считаются внутри. Вся
    временная диагностика [W4Sel] удалена. Версия: ide-settings-ui v21.
    ПРАВИЛО: для кастомных дропдаунов с попапом в body закрывать по
    click-фазе и проверять принадлежность и к кнопке, и к попапу.
  - **Убран Forced reflow** (12-я итерация, по_logs_пользователя).
    `positionPopup` чередовал записи style (visibility/hidden) с чтениями
    layout (scrollHeight/offsetWidth) → Chromium логировал
    `[Violation] Forced reflow`. ФИКС: перестроен порядок «сначала все
    чтения layout (scrollHeight/offsetWidth/getBoundingClientRect), потом
    все записи style (top/left) пакетно в конце»; убраны промежуточные
    `visibility=hidden`/`hidden=false` внутри positionPopup (попап уже
    виден — openPopup снимает hidden до вызова). Версия: ide-settings-ui
    v22. ПРАВИЛО: в функциях позиционирования не чередовать write/read —
    группировать чтения и записи отдельно, иначе Forced reflow.

- [2026-12-25] **«Откатить весь ход агента»** — кнопка «↩ Откатить ход» в
  пузырях финальных (done) сообщений агента, если ход менял файлы:
  - Backend (`sources/server/agent-tools.js`): у снапшотов появилось поле
    `seq` (монотонный счётчик `snapshotSeq`); IPC `agent-mark-turn`
    (`agentMarkTurnStart`) создаёт в начале каждого хода метку
    `turnMarks[] = {markId, keyToSeq}` (seq последнего снапшота каждого
    файла, максимум 20 метк); IPC `agent-revert-turn`
    (`agentRevertTurn(root, files, markId)` / `_revertFileToTurnStart`)
    откатывает каждый файл к первому снапшоту с `seq >` метки (= состояние
    на момент начала хода); файл, созданный в ходу (снапшот `content:null`)
    — удаляется; после отката снапшоты хода отбрасываются, снапшоты
    прошлых ходов сохраняют (поэтому откат старых ходов по своим markId
    работает корректно); seq-сравнение устойчиво к вытеснению снапшотов
    (ring buffer 5 на файл); проверка синтаксиса перед записью отката
    (при ошибке — текущее состояние восстанавливается); реэкспорт через
    `agent.js`, регистрация в `ipc.js` (`CORE_ACTIONS` пополняется сам).
  - Frontend (`sources/js/agent-run.js`): перед главным циклом вызов
    `agent-mark-turn` (markId хода), в ветке done —
    `doneMsg.agentTurnResult = { changedFiles, task, turnMarkId, reverted }`
    + `saveState()` (переживает перезапуск приложения).
  - UI (`sources/js/chat-render.js` + `sources/js/agent-ui.js`): кнопка
    в блоке действий assistant-сообщения при наличии `agentTurnResult`;
    `revertAgentTurn(idx, btn)` — confirm со списком файлов, IPC,
    смена надписи на «✓ Ход откатан» (disabled) либо возврат кнопки при
    ошибке; экспорт `window.revertAgentTurn`.
  - Дублирующая кнопка не появляется для чатовых/вопросных задач
    (нет write-действий → `changedFiles` пуст).
  - Версии: chat-render v18, agent-ui v25, agent-run v44.
  - Проверка: `node --test sources/server/tests.test.js` — 27/27;
    smoke-тест `.test/smoke.mjs` (9 проверок: восстановление,
    удаление созданных файлов, повторный откат, skip без изменений,
    многоходовой откат по своим markId, fallback без markId,
    неизвестная метка) — ALL OK.

- [2026-12-25] **Кнопка «Новый чат» — шрифтовая иконка вместо «+»**:
  в index.html `#newChatBtn` (`.sessions-btn-icon.btn-new`) текстовый «+»
  заменён на `<i class="ti ti-plus"></i>`. Класс `.ti` уже в списке
  vertical-align-исключений tabler-icons.css (`.sessions-btn-icon .ti`),
  центрирование в кнопке даёт inline-flex. Версия: chat.css v50.

- [2026-12-25] **Живые статусы splash-экрана**: статичная надпись
  «Загрузка...» в index.html заменена на первую фазу «Загрузка ядра…» —
  она видна с момента рендера HTML, без « долгого висения » generic-текста.
  Далее boot.js (`SPLASH_PHASES` — «Загрузка UI…», «Загрузка функционала…»,
  «Загрузка плагинов…», «Загрузка ИИ-моделей…», «Восстановление сессии…»,
  «Почти готово…») сменяет фразы: первая ставится сразу при загрузке
  boot.js; для каждой надписи — СВОЁ базовое значение паузы (260/420/300/
  500/350/460/250 мс) + случайный джиттер ±100 мс (`_splashPhaseDelay`,
  не ниже 0) — «неритмичная» имитация этапов; `_hideSplash()` останавливает
  таймер. Анимация появления строки — `.splash-swap` (keyframes
  `splash-swap-in` в splash.css, отключена при prefers-reduced-motion), у
  `.splash-title` зафиксирован min-width 180px против «прыжков» ширины.
  Версии в index.html: splash.css v6, boot.js v25.

- [2026-12-25] **Иконки файлов и папок в дереве — палитра Material Icon Theme**:
  - Плагин `plugins/file-icons/frontend/index.js`: цвета иконок типов файлов
    переведены на палитру Material Icon Theme (официальные цвета SVG 5.x):
    js `#ffca28`, ts `#0288d1`, html `#e65100`, css `#42a5f5`, json `#f9a825`,
    md `#42a5f5`, python `#0288d1`, react `#00bcd4`, sass `#ec407a`,
    vue `#41b883`, svelte `#ff5722`, docker `#0288d1`, go `#00acc1`,
    rust `#ff7043`, php `#1e88e5`, swift `#ff6e40`, c# `#0288d1`,
    pdf `#ef5350`, xml `#8bc34a`, git `#e64a19`, terminal `#03a9f4` и др.
  - Special-case по ИМЕНИ файла (`setFileIconByName`): `package.json` /
    `package-lock.json` → зелёный шестиугольник (`ti-hexagon`, `#8bc34a`),
    `LICENSE` → оранжевый (`#ff5722`), `README.md` → синяя «i»
    (`ti-info-circle`, `#42a5f5`), `.gitignore` → красный git.
  - Иконки папок (`setFolderIcon`): по имени подбирается цветной класс —
    `node_modules` `#8bc34a`, `js` `#ffca28`, `images` `#009688`,
    `fonts` `#ff5252`, `server` `#fbc02d`, `styles`/`css` `#42a5f5`,
    `plugins` `#0288d1`, `sources` `#4caf50` и т.д. Неизвестные папки —
    нейтральная серая `ti-folder`. Иконка папки — всегда Tabler `ti-folder`.
  - Ядро: `plugin-registry.js` — новые хуки `setFolderIcon/getFolderIcon`,
    `setFileIconByName/getFileIconByName`; `core-helpers.js` `badgeFor`
    сначала спрашивает иконку по имени файла, затем по расширению;
    `sidebar.js` рендерит иконку папки (`span.folder-icon`) между шевроном
    и именем. CSS: `file-icons.css` (файлы + папки, классы `.folder-*`,
    `.w4-*`) и синхронно `git.css` (иконки в списке git).

- [2026-12-24] **Секция GIT — новый список файлов + очередь коммита**:
  - Строка файла (`plugins/git/frontend/index.js` → `renderGitFiles`):
    иконка типа (badgeFor) → имя файла → путь до директории (приглушённо,
    `.git-file-dir`, direction:rtl — обрезается начало длинного пути) →
    `+N −M` строк → буква действия справа цветным текстом (`.git-file-status`
    без подложки: M жёлтый, A зелёный, D красный, R акцент, ? серый). Статистика
    и флаг всегда прижаты к правому краю (для файлов без директории — пустой
    `.git-file-spacer` с flex:1).
  - Чекбоксы и кнопка «Все» УДАЛЕНЫ. По умолчанию все файлы попадают в
    коммит; состав коммита = все файлы статуса минус игнорируемые
    (`gitCommitQueuePaths()`). В шапке поля коммита (`#gitCommitCount`)
    выводится «в очереди / пропущено» (`5 / 2`; при нуле игнора — только
    число), tooltip с расшифровкой.
  - Игнор очереди: персистентный Set per-root (`localStorage`
    `aich.gitIgnored.v1::<root>`; `_ensureGitIgnored/_persistGitIgnored/
    _pruneGitIgnored`). Игнорируемый файл: класс `.git-file-ignored`
    (opacity .45 + зачёркнутое имя) + иконка `ti-eye-off`.
  - Контекстное меню по ПКМ (`showGitFileContextMenu`): Открыть файл /
    Игнорировать очередь ↔ Вернуть в очередь / Откатить изменения. Меню —
    отдельный `#gitContextMenu` с существующим классом `.tree-context-menu`
    (стили из sidebar.css); закрытие: клик вне, Escape, blur, скролл списка.
  - Кнопка ↺-discard в строке удалена — откат теперь только через ПКМ.
  - Заодно удалён мёртвый CSS: `.git-file-checkbox`,
    `.git-file-discard-btn`, `.git-commit-select-all`, `.git-file-path`.
  - `.git-commit-section`: padding выровнен по кругу (`var(--sp-3)` вместо
    `sp-2 сверху / sp-3 снизу`) — кнопка «Синхронизировать» теперь
    отцентрирована вертикально в блоке.

- [2026-12-24] **Подсветка изменённых строк в редакторе (плагин git)**:
  - БАЗА СРАВНЕНИЯ — HEAD (вариант B): подсвечиваются незакоммиченные правки
    (staged + unstaged), т.е. всё, что уйдёт в следующий push. Работает
    только при активном плагине git и текстовой вкладке внутри проекта.
  - Backend (`plugins/git/backend/index.js`): новый IPC `git-changed-lines`
    → `getGitChangedLines(root, path)` — парсит хунки `git diff -U0 HEAD --
    <path>` в номера строк нового файла; untracked → все строки (лимит
    200000); бинарные/битые репозитории → []. Проверено живьём на этом же
    репозитории (modified/untracked/clean/missing).
  - Frontend плагина: `refreshEditorGitMarkers()` — гейты (плагин включён →
    вкладка text/root есть → isRepo → файл есть в status-списке, иначе
    ноль IPC-вызовов) → `cm.instance.setGitLines(Set)`. Защита от гонки:
    `_gitMarkersReqKey`, устаревшие ответы игнорируются. Вызывается из
    хуков onTabChanged / onFilesSaved / onPluginToggled и из finally
    refreshGit (покрывает commit/discard/sync/manual refresh). Очистка —
    clearGitView/onProjectClosed и при выключении плагина.
  - CodeMirror (`editor-codemirror.js`): класс `GitLineBarMarker` (GutterMarker)
    + компартмент `gitGutterCompartment` с `gutter({class:"cm-git-gutter"})`;
    ВАЖНО: компартмент объявлен ДО `lineNumbersCompartment` в extensions —
    порядок гуттеров = порядок extensions, поэтому полоска рендерится ЛЕВЕЕ
    номеров строк. Методы моста: `setGitLines(Set|null)`.
  - КРИТИЧЕСКИЙ УРОК (исправлено после бага «пропали номера строк»):
    `gutter().config.markers` — это `(view) => RangeSet<GutterMarker>` (как
    у foldGutter: `RangeSetBuilder.add(lineFrom, lineFrom, marker)`), а НЕ
    per-line функция `(view, lineNo) => marker|null`. При неверной сигнатуре
    внутренности syncGutters падают («Cannot read properties of null
    (reading 'isEmpty')») и гуттер ломает renders ВСЕХ гуттеров — номера
    строк исчезают. Проверено headless-тестом на jsdom (@codemirror/view
    6.34.1 + vendor-бандл): без маркеров/с маркерами/после сброса
    lineNumbers=6 стабильно, полоски рендерятся по числу строк в Set.
  - CSS (`plugins/git/frontend/git.css`): `.cm-git-gutter` — padding/min-width
    0 (без маркеров колонка схлопывается, сдвига нет); `.cm-git-line-bar` —
    3px полоса #e8b543, высота `1lh` (+min-height фолбэк; height:100% не
    работал бы — auto-родитель).
  - `plugin-registry.js`: (1) `setPluginEnabled` диспетчеризует новое событие
    `onPluginToggled(id, enabled)` БЕЗ фильтра disabled — иначе выключенный
    плагин не смог бы убрать свои следы из UI/редактора; (2) entry-скрипты
    плагинов теперь грузятся с кешбастом `?v=Date.now()` (раньше без него —
    WebView2 мог отдать старый index.js плагина после обновления).
  - Версии: plugin-registry v15, editor-codemirror v24. Стили/скрипты плагина
    кешбастятся автоматически.
  - Нюанс: подсветка отражает состояние файла НА ДИСКЕ (обновление по
    сохранению); несохранённые правки в буфере не подсвечиваются до Ctrl+S.

- [2026-12-24] **Жёлтая подсветка изменённых файлов в дереве проекта +
  мгновенное снятие следов плагина git**:
  - `sidebar.js`: глобальное состояние `_gitModifiedPaths` / `_gitDirtyPaths`
    и хелперы `window._gitMarkModified(paths)` / `window._gitClearModified()`
    (папки на пути к изменённому файлу строятся автоматически). В
    `renderNode()` файлам даётся класс `tree-git-modified`, папкам —
    `tree-git-folder`. Классы живут в DOM-состоянии, а renderFileList
    перерисовывается часто (фильтр/папки/F5) — состояние держится в sidebar.
  - `styles/sidebar.css`: `.tree-git-modified .name` → #e8b543 (тот же цвет,
    что гуттер), badge сепия-фильтр; `.tree-git-folder .name` → тот же цвет
    с альфой 0.85. Активная вкладка/used перекрывают подсветку (CSS-порядок).
  - Плагин git: `syncGitTreeHighlight()` вызывается из refreshGit после
    КАЖДОГО изменения gitStatusCache (все ветки, включая ошибки/не-repo/
    git недоступен) и из refreshGitBadgeOnly. При включении плагина
    (`onPluginToggled` enabled=true) дополнительно запускает refreshGit()
    со свежим статусом.
  - МГНОВЕННОЕ ВЫКЛЮЧЕНИЕ без перезагрузки IDE: `clearGitUiTraces()` (гуттер
    + дерево) вызывается из `onPluginToggled` при disabled=true — событие
    диспетчеризированное через setPluginEnabled БЕЗ фильтра disabled.
    Дополнительно: сброс `_gitClearModified()` в loadRoot (смена проекта) и
    в закрытии проекта (actions.js) — защита от «залипшей» подсветки чужого
    проекта; гейт getDisabledSet внутри refreshEditorGitMarkers чистит оба
    следа даже если хук не сработал.
  - Версии: sidebar v28, actions v19 (plugin-registry/editor-codemirror —
    как в предыдущем пункте, entry/CSS плагина кешбастятся автоматически).

- [2026-12-24] **Исправлены гонки git-подсветки (баги пользователя)**:
  - БАГ 1 «при выключении плагина полоски/жёлтые файлы остаются»: синхронная
    очистка по onPluginToggled ПРОИГРЫВАЛА гонку — уже запущенные async-цепочки
    (refreshEditorGitMarkers после await ipcCall, фоновый refreshGit)
    завершались ПОСЛЕ очистки и возвращали следы. ФИКС: пост-гейт `_isDisabled()`
    после КАЖДОГО await внутри refreshEditorGitMarkers (результат не применяется,
    если плагин выключили во время запроса); ДРУГОЙ слой защиты — sidebar сам
    не рендерит git-классы при выключенном плагине (`_gitColoringAllowed()`,
    живой гейт через getDisabledSet в _gitIsModified/_gitFolderIsDirty), т.е.
    даже «поздний» вызов _gitMarkModified ничего не отрисует.
  - БАГ 2 «бейдж/полоски/дерево появляются только после захода в раздел Git /
    редактор»: при включении плагина onPluginToggled запускает полный
    refreshGit() (badge+дерево сразу) + syncGitTreeHighlight() +
    refreshEditorGitMarkers(); refreshEditorGitMarkers при догрузке статуса
    теперь тоже вызывает syncGitTreeHighlight(). Полоски в редакторе всё же
    требуют активной текстовой вкладки (onTabChanged) — это by design.
  - clearGitView (onProjectClosed) дополнительно чистит дерево.
  - Версия: sidebar v29.

- [2026-12-24] **Гарантия исчезновения гуттера при выключении git** (баг
  «деревo очистилось, а полоски остались»): headless-тест кода гуттера
  показал, что setGitLines(null) работает корректно (bar 3→0) — значит
  хук плагина/async-цепочка не дошли до очистки. УСИЛЕНО:
  - `clearGitUiTraces()` в плагине: каждый шаг изолирован try/catch с
    console.error (сбой одного не блокирует остальные);
  - plugin-registry.setPluginEnabled: при disabled id==="git" вызывается
    window.cm?.instance?.setGitLines?.(null) ПРЯМО из диспетчера — гарантия
    независима от хуков плагина и его async-гонок; затем renderFileList()
    (перерисовка дерева со сбросом晚ных классов через живой гейт).
  Если после этого полоски ВСЁ РАВНО остаются — проблема в кешe WebView2
  (старый editor-codemirror без setGitLines или старый плагин): нужен полный
  перезапуск приложения (_restart.ps1), не Ctrl+R.

- [2026-12-24] **Мгновенное появление маркеров при ВКЛЮЧЕНИИ git-плагина**
  (баг: полоски появлялись только после захода в раздел Git): выключение
  чинилось гарантией диспетчера, включение полагалось только на хук — и не
  дотягивало. ФИКС (plugin-registry.setPluginEnabled, симметрично выключению):
  при enabled && id==="git" диспетчер сам вызывает window.syncGitTreeHighlight()
  и window.refreshEditorGitMarkers() + повторный refreshEditorGitMarkers через
  300 мс (страховка от гонок холодного кэша статуса). Плюс точечная диагностика
  console.info/warn в refreshEditorGitMarkers: каждая ранняя ветка логирует
  причину («плагин выключен», «нет активной текстовой вкладки», «не repo»,
  «файл не изменён», «устаревший ответ», «git-changed-lines вернул пусто») либо
  успех («маркеры применены: путь, N строк») — при баге смотреть консоль F12.
  Версия: plugin-registry v16.

- [2026-12-24] **Исправлен TypeError в onPluginToggled (корень бага «полоски
  при включении появляются только после захода в Git»)** — лог консоли дал
  точный ответ: `rt.onPluginToggled.apply(rt, id, !!enabled)` бросал
  «CreateListFromArrayLike called on non-object», потому что apply требует
  ВТОРОЙ аргумент МАССИВОМ (`apply(rt, [id, enabled])`). Исключение роняло
  весь блок гарантированного включения в setPluginEnabled ДО вызова
  syncGitTreeHighlight()/refreshEditorGitMarkers — гарантии не срабатывали,
  хук плагина работал сам по себе (виден лог «маркеры применены»). ФИКС —
  массив в apply; аналогичных мест больше нет (grep по .apply). Проверка:
  лог должен показывать «[git] markers применены» сразу после включения.

- [2026-12-24] **UI-правки дерева проекта** (sidebar.css v17):
  - Иконка поиска в поле «Фильтр файлов» (.sidebar-filter::before) не имела
    color — наследовала фон панели и сливалась с полем. Добавлен явный
    color: var(--text-faint), opacity 0.5→0.9.
  - Убрана левая граница активного файла (.tree-item.active::before, 2px
    accent-бар) — правило удалено целиком; фоновое выделение .active
    сохранено (по просьбе пользователя).

- [2026-12-24] **Иконка поиска в фильтре файлов — доведена**: первая правка
  (color+opacity у ::before) не помогла — пользователь увидел «иконка есть,
  но под слоем». Причина: поле ввода использует backdrop-filter, который
  создаёт собственный стеклейбинг и мог перекрывать псевдоэлемент родителя.
  РЕШЕНИЕ: иконка — отдельный DOM-элемент <span class="sidebar-filter-icon">
  (<i class="ti ti-search">) с z-index:2 поверх input; ::before удалён. Базовый
  .ti задаёт min 16px (конвенция проекта) — перебито на 13px для мелкого поля.
  Изменены index.html + sidebar.css (v17). Самотест 12/12.

- [2026-12-24] **Приватность в Настройки → Основное переделана в строку
  «как переключатели»** (ide-settings-ui.js v11): заголовок группы остался
  «Приватность», внутри — обычная `.ide-settings-row`: слева title
  «Очистить сохранённые данные» + hint (что удаляется и что остаётся), справа
  кнопка `.ide-settings-clear-btn` с иконкой ti-trash («ti-eraser» нет в
  локальном subset tabler-icons — проверено grep по tabler-icons.css). Поведение
  clearAppData() не изменено. Убран отдельный блок текста+большая кнопка.

- [2026-12-24] **Запоминание позиции скролла при открытии файла**:
  - Новый `sources/js/editor-scroll-memory.js`: единый store позиций
    (localStorage `aich.editorScroll.v1`, ключ `root::path`, LRU ≤ 300
    записей). Захват — дебаунс 500 мс по scroll-событиям активной вкладки
    (CM: `getTopVisibleLine()`; fallback textarea: оценка по scrollTop).
    Flush синхронно в `beforeunload`. Внешние файлы (root=null) и image-
    табы не запоминаются. ПРИНЦИП: у вкладки НЕТ своей копии позиции —
    единственный источник истины store (урок прошлого отката фичи:
    дубль `tab.line` + localStorage давал рассинхрон).
  - `editor-codemirror.js`: методы моста `getTopVisibleLine()` /
    `scrollToTopLine(line)` (y:"start", курсор не трогает) + passive
    scroll-слушатель на `view.scrollDOM` → `EditorScrollMemory.recordActive()`.
  - `editor-tabs.js`: в `restoreTabState()` после установки курсора —
    `EditorScrollMemory.applyAfterOpen(tab)` (двойной rAF — CM6 needs
    measurement pass after setValue). Приоритет у запомненной строки,
    курсор восстанавливается как прежде.
  - `editor.js`: в safety-net onCmLoaded (300 мс) повторный applyAfterOpen —
    холодный старт: restoreSession открывает файлы до инициализации CM.
  - Настройки → Редактор → группа «Открытие файлов»: переключатель
    `editorRememberScroll` (по умолчанию ВКЛ; `DEFAULT_IDE_SETTINGS`).
    При выключении чтение игнорируется, запись прекращается; данные
    сохраняются (обратное включение работает сразу).
  - `index.html`: добавлен скрипт `editor-scroll-memory.js?v=1`; версии
    подняты: editor v26, editor-tabs v14, ide-settings-core v8,
    ide-settings-ui v9, editor-codemirror v22.

- [2026-12-22] **Полная переделка агента «как часы» (v2)**:
  - `sources/js/agent-run.js`: переписан ядро цикла на чистый
    resilient-цикл без guard-стопов. Добавлены: события через
    `onEvent` (step/action/plan/progress/done/stopped/error/checkpoint),
    режим плана (`opts.planMode` → агент сначала строит план, ждёт
    подтверждения), чекпоинты после каждого шага (резюме/продолжение),
    пауза/стоп/продолжение (`pauseAgent`/`stopAgent`/`resumePausedAgent`).
    Убраны: `guardNoProgress`, `guardStepsWithoutWrite`,
    `guardTotalReads`, `guardIdleStreak`, `guardRepeatedFragments`,
    `guardLoopDetection`, пинки «ХВАТИТ ЧИТАТЬ» и т.п.
  - `sources/js/agent-run-guards.js`: очищен — оставлены только
    `checkHardLimits` (мягкий потолок шагов + таймаут + подряд ошибок)
    и `isRefusalMessage` (детект отказа для мягкого напоминания).
  - `sources/js/agent-ui.js`: добавлена панель управления агентом
    (прогресс «Шаг N/M · Прочитано X · Изменено Y · мм:сс», кнопки
    Пауза/Стоп/Продолжить, переключатель «Режим плана»), рендер плана,
    обработчик событий `handleAgentEvent`, обёртка
    `withAgentPanelEvents`. Все существующие функции сохранены.
  - `index.html`: добавлена `#agentControlPanel` между чатом и input,
    версии подняты (`chat.css?v=36`, `themes.css?v=21`,
    `agent-ui.js?v=14`).
  - `sources/styles/chat.css` / `themes.css`: стили панели прогресса,
    кнопок, плана (тёмная + светлая тема).
  - `sources/server/config.js`: обновлён `AGENT_SYSTEM_PROMPT` —
    добавлен режим D (PLAN) и действие `plan`, смягчены лимиты
    ANALYSIS («4–6 файлов» → «сколько нужно»), заменены «АБСОЛЮТНЫЕ
    ЗАПРЕТЫ» на «ВАЖНЫЕ ПРАВИЛА» (убраны жёсткие запреты на
    перечитывание/циклы).
  - Причина: старые guard-механики душили агента пинками и стопами на
    «кажущихся» зацикливаниях, не давая работать «как часы».
- [2026-12-22] **Актуализация детектора кэша**:
  - `sources/js/agent-run-guards.js`: порог `guardNoProgress` поднят
    `cachedDuplicateReadsTotal >= 3` → `>= 6`; до порога выдаётся пинок
    «ХВАТИТ ЧИТАТЬ, верни done» вместо мгновенного стопа;
  - `sources/js/agent-run.js`: детект повторного чтения переведён с
    `execMeta.fromCache` / текста `ПОВТОРНОЕ ЧТЕНИЕ` на локальный
    счётчик фрагментов `ctx.fileReadCount[`${path}:${offset||0}`]`
    (`fromCache === true` и для свежих фрагментов → ложные срабатывания);
    сброс `fileReadCount` вместе с `cachedDuplicateReadsTotal` на
    write-действиях;
  - `guardRepeatedFragments` — единый порог `MAX_FRAGMENT_READS = 8` для
    всех `taskKind` (включая question), а не 3;
  - регекс `isDuplicateReadExec` расширен до
    `/уже (был )?прочитан в этой (сессии|сеансе)/i`.
  Причина: порог 3 и детект по `fromCache` давали стоп на первом же шаге
  нового сообщения (счётчик восстанавливался из памяти сессии) и агент
  не успевал дать ответ.
- [2026-12-21] **Фикс зацикливания агента на кэше (question-задачи)** —
  `sources/js/agent-run.js`: счётчик `cachedDuplicateReadsTotal` в `ctx`;
  детект cached-чтения в ok-ветке (`execMeta.fromCache` или текст
  `ПОВТОРНОЕ ЧТЕНИЕ` / `НЕ ЧИТАЙ ЕГО СНОВА` / `из кэша сессии`);
  сброс счётчика на write-действиях; `idleStreak` для
  `read_file/list_dir/grep` не инкрементируется при `isQuestionTask`;
  вызов `guardNoProgress(ctx)` первым в main loop;
  `sources/js/agent-run-guards.js`: новый `guardNoProgress` (порог 3 для
  question-задач), `guardIdleStreak` early-return для question-задач,
  `guardRepeatedFragments` порог 3 для question-задач,
  сообщения `guardStepsWithoutWrite` / `guardTotalReads` /
  `guardRepeatedFragments` корректны для question-задач («ответ так и не
  дан» вместо «ничего не менял»). Причина: freellmapi на задаче
  «Проанализируй проект, найди баги, предложи решения» (taskKind=plan)
  26 шагов читала файлы по кругу, т.к. сервер отдаёт повторное чтение
  как `ok` + предупреждение, а `isDuplicateReadExec` в error-ветке
  срабатывает только на текст `"уже прочитан в этом сеансе"` (а сервер
  пишет `"уже был прочитан в этой сессии"` — регекс не совпадает).
  Стоп на ~21-м шаге вместо 26-го, с осмысленным сообщением.
- [2026-12-21] **Splash вынесен в `splash.css`, задержка 0.5 с перед скрытием**:
  - удалены `sources/server/splash.js` и `sources/splash.html`;
  - splash-разметка (`<div id="splash">` + `body.splash-active`) — в `index.html`
    сразу после `<body>`, стили — в `sources/styles/splash.css?v=1`
    (подключён последним в `<head>` после `themes.css`);
  - `sources/server/window.js` — убраны `SPLASH_*`, `buildSplashHtml`,
    `loadHtml`, `page-load-finished` + fallback 1 с; `win.center()` →
    `win.show()` → сразу `loadUrl("app://localhost/index.html?t=…")`;
  - плавный переход splash → app: `#splash.splash-hide { opacity: 0 }`,
    `.app` transition opacity (0.88 → 1), `prefers-reduced-motion`
    отключает transition;
  - `sources/js/boot.js` — `_hideSplash()` в `finally`: снимает `.splash-active`,
    вешает `.splash-hide` на `#splash`, удаляет узел через
    `SPLASH_FADE_MS + 60` мс; константы `SPLASH_HIDE_DELAY_MS = 500`
    (задержка перед началом скрытия), `SPLASH_FADE_MS = 260`
    (`index.html`: `splash.css?v=1`, `boot.js?v=20`).
- [2026-12-21] **Оптимизация старта и чистка**:
  - убран сброс кэша WebView2 при старте (`window.js`);
  - один IPC `set-window-chrome` вместо двух (`theme.js`, `ipc.js`);
  - серверный reasoning-gate в `ipc.js` (`makeStreamOnDelta`);
  - цвета окна/заголовка читаются из CSS (`theme.js`);
  - `CORE_ACTIONS` авто из `ipc.js` (`selftest.js`);
  - DWM через `koffi` без PowerShell (`dwm.js`, `package.json`);
  - загрузка приложения по `page-load-finished` + fallback 1 с (`window.js`) —
    _устарело, см. запись выше_;
  - splash-HTML вынесен в `sources/splash.html` + `splash.js` — _устарело,
    см. запись выше_;
  - `window.js` разделён: `icon.js`, `dwm.js`, `splash.js` — _устарело
    частично: `splash.js` удалён, см. запись выше_;
  - из `icon.js` удалён PNG-декодер (только BMP 32bpp).
- [2026-12-21] **Терминал: копирование вывода и история команд** —
  `sources/plugins/terminal/frontend/section.html` (кнопки
  `#terminalCopyBtn`, `#terminalHistoryBtn`; панель `#terminalHistoryPanel`),
  `frontend/index.js` (`copyTextToClipboard`, `copyTerminalOutput`,
  `renderTerminalHistory`, `deleteTerminalHistoryItem`,
  `clearAllTerminalHistory`, `toggleTerminalHistory`; закрытие по клику
  вне/Esc), `frontend/terminal.css` (стили панели истории, светлая/тёмная).
- [2026-12-21] **Центрирование окна** — `sources/server/window.js`
  (`win.center()` перед `win.show()`).
- [2026-12-21] **Сплэш-экран в теме + без вспышки темы при старте** —
  `sources/server/theme-store.js` (новый), `sources/server/window.js`
  (`SPLASH_COLORS`, `makeSplashHtml` с `icon.ico` data-URL;
  `visible:false` → `loadHtml` → `show` → 200 мс → `loadUrl`; инъекция
  `data-theme` в `index.html` в протоколе `app://`), `sources/server/ipc.js`
  (`saveThemePreference`), `index.html` (inline-скрипт темы убран,
  `theme.js?v=6`).
- [2026-12-21] **Цвет заголовка/рамки окна под тему (DWM) и фон WebView2** —
  `sources/server/window.js` (постоянный PowerShell-воркер `startPsWorker`,
  экспорт `setTitleBarColor`), `sources/server/ipc.js` (`set-window-bg`,
  `set-window-titlebar-color`), `sources/js/theme.js` (`_syncWindowChrome`,
  `WINDOW_BG`, `TITLEBAR_COLOR`), `sources/server/selftest.js`
  (`CORE_ACTIONS`), `index.js` (`registerIpcHandlers(webview, appRoot)` —
  без `win`).
- [2026-12-21] **Иконка окна** — `sources/server/window.js` (`parseIco`:
  PNG-embedded ICO через `decodePngToRgba`/`zlib.inflateSync`, корректная
  высота BMP 32bpp).
- [2026-12-20] **Фикс самопроверки** — `selftest.js`: импорт
  `AI_MODELS` из `../ai-models/index.js` (было `AI_PROVIDERS` из
  `config.js` — после рефакторинга моделей такого экспорта нет,
  модуль падал при загрузке → «Самопроверка не вернула отчёт»),
  `checkConfig` проверяет `AI_MODELS`, в `CORE_ACTIONS` добавлен
  `register-allowed-path`.
- [2026-12-20] **Reasoning-gate при стриме** — `send.js`,
  `chat-actions.js` (reasoningDelta копится только при `thinking=true`),
  `index.html` (`chat-actions?v=10`, `send?v=16`).
- [2026-12-20] **Курсор `|`** — `chat-render.js`
  (`_makeStreamingCursor`: `"▊"` → `"|"`), `index.html`
  (`chat-render?v=12`).
- [2026-12-20] **Фикс мигания pending-блока** — `chat-render.js`
  (`updatePendingLog` ищет `.turn-pending`; `_attachCursor` +
  переиспользование `savedCursor`, чтобы не перезапускать пульсацию),
  `chat-actions.js` (`regenerateMessage` в тике зовёт `updatePendingLog`),
  `index.html` (`chat-render?v=11`, `chat-actions?v=9`).
- [2026-12-20] **«Печатающий» стриминг** — `chat-render.js`
  (`_revealedLen`, `_revealedContent`, `_nextRevealLen`,
  `STREAM_RENDER_INTERVAL_MS = 40`, `STREAM_REVEAL_CHARS = 3`),
  `send.js` / `chat-actions.js` (тик `setTimeout`, раскрытие по
  `_nextRevealLen`), `index.html` (`chat-render?v=10`,
  `chat-actions?v=8`, `send?v=15`).
- [2026-12-20] **Плавность стриминга (шаг 1)** — `chat-render.js`
  (`STREAM_RENDER_INTERVAL_MS`, без `hljs`/`enhanceCodeBlocks` в
  полёте, сохранение scroll `<pre>`), `send.js` / `chat-actions.js`
  (throttle `setTimeout` вместо rAF), `index.html`
  (`chat-actions?v=7`, `send?v=14`; `chat-render` уже был `v=9`).
- [2026-12-20] **Стриминг фаза 2 (regenerate)**:
  - `chat-actions.js` — `regenerateMessage` для `mode: "ask"`,
    `analyze-project`, `analyze-project-full` теперь стримит через
    `ipcCall(..., { onProgress })`: дельты копятся в `msg`, throttle rAF,
    `msg._streaming = true`, финальный `replaceMessageAt`. Агент
    (`mode: "agent"`) — по-прежнему без стриминга (JSON).
  - `chat-render.js` — `_makeStreamingCursor` без inline-стилей (только
    класс `.streaming-cursor`), анимация пульсации через Web Animations API.
  - `chat.css` — блок `.streaming-cursor` (margin/font-weight/color для
    тёмной темы).
  - `themes.css` — `html[data-theme="light"] .streaming-cursor { color: #0969da }`.
- [2026-12-20] **Стриминг фаза 1**: ask-ai + analyze-project\* финал;
  `parseOpenAIStreamChunk`, `requestUrlStream`, `tryProviderStream`,
  `capabilities.streaming`, `ipcCall(..., { onProgress })`,
  `_renderPendingBlock` (стриминг-контент + курсор).
- [2026-12-20] **AI-модели как плагины**: `sources/ai-models/*`,
  `defineOpenAIModel`, `AI_MODELS`, `providerConfigs`, `providers-list`,
  `buildAIPayload`, тесты `tests.test.js`.
- [2026-12-20] **Fix continueMessage** для агентских ответов,
  **fix regenerateMessage** без `savedContext`, **fix делегирования**
  в dropdown, keyboard nav, disabled-модели серым, «⚙️ не настроено»,
  светлая тема `.dd-agent .selected`.
- [2026-12-20] `reportFailure` (дедупликация), `provider.maxTokens/temperature`.

## 5. Открытые вопросы / TODO

- [ ] **Стриминг при `thinking: true`**: сейчас сервер уходит на не-стрим.
      Можно буферизовать `<thinking>` до `</thinking>`, потом стримить
      answer. Отдельная задача.
- [ ] **Перенести reasoning-gate внутрь `tryProviderStream` (`ai.js`)** —
      сейчас фильтрация `reasoningDelta` при `thinking=false` сделана в
      `ipc.js` (`makeStreamOnDelta`); `ai.js` всё ещё вызывает `onDelta`.
- [x] **Нативный tool-calling** — реализован 2026-12-25 (см. раздел 4);
      `capabilities.tools: "native"` объявлен у AIAI.BY
      (`sources/ai-models/aiai-by.js`). Осталось: живой прогон агента
      с AIAI.BY (если выбранная в настройках модель не support'ит tools —
      автоматический fallback на JSON-текст).
- [ ] **Фронтенд на ES-модули** — инкрементально.
- [ ] **Inline-стили** `_makeModelConfigPanel` / `renderAISettings` →
      CSS-классы в `settings.css`.
- [ ] **Разбить `agent-run.js`** (~1200 строк) на фазы, если продолжит расти.
- [ ] **Опечатка в `isDuplicateReadExec` (agent-run.js)** —
      регекс `"уже прочитан в этом сеансе"` не совпадает с серверным
      `"уже был прочитан в этой сессии"`. Из-за этого error-ветка
      повторного чтения никогда не срабатывает. Требует `agent-tools.js`
      (уточнить точную формулировку) + правку регекса. Пока обходимся
      детектором cached-чтения в ok-ветке (см. запись от 2026-12-21).
      ⚠ Проверено 2026-12-25: `isDuplicateReadExec` в коде отсутствует
      (grep по sources/ пуст) — пункт устарел, требует
      переформулировки перед выполнением.
- [ ] **Серверный `read_file` при повторном чтении** — было бы чище
      возвращать error вместо `ok` + предупреждение. Тогда сработает
      существующая error-ветка (после фикса регекса). Требует
      `agent-tools.js` + `agent.js` (парсинг ошибки).

## 6. Индекс файлов

| Путь                                  | Описание                                                          | Примечание                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.html`                          | Каркас приложения + splash-разметка                               | `splash.css?v=1` (последний), `chat.css?v=50`, `themes.css?v=19`, `chat-render?v=18`, `cha |
| `sources/server/window.js`            | Окно, протокол `app://`, WebView2, запуск                         | `createApp()`, без сброса кэша, без splash-флоу (splash в `index.html`)                                                                                |
| `sources/server/icon.js`              | Парсер ICO (BMP 32bpp)                                            | `parseIco`                                                                                                                                             |
| `sources/server/dwm.js`               | DWM через `koffi`                                                 | `setTargetHwnd`, `setTitleBarColor`                                                                                                                    |
| `sources/server/theme-store.js`       | Хранилище темы (`.data/ui-theme.json`)                            | `readSavedTheme`, `saveThemePreference`, `injectThemeIntoHtml`                                                                                         |
| `sources/server/ai-compat.js`         | OpenAI-адаптер + `defineOpenAIModel` + stream                     |                                                                                                                                                        |
| `sources/server/ai-providers.js`      | Провайдеры, `requestUrlStream`                                    |                                                                                                                                                        |
| `sources/server/ai.js`                | Fallback-цикл, `tryProviderStream`                                | стриминг только при `!thinking`; `reasoningDelta` эмитится всегда                                                                                      |
| `sources/server/analysis.js`          | Анализ проекта                                                    | финальный `callAI` — stream                                                                                                                            |
| `sources/server/ipc.js`               | IPC-роутер                                                        | `set-window-chrome`, `makeStreamOnDelta`, `CORE_ACTIONS`                                                                                               |
| `sources/server/selftest.js`          | Самопроверка (headless)                                           | `CORE_ACTIONS` из `ipc.js`; `AI_MODELS` из реестра                                                                                                     |
| `sources/js/core-ipc.js`              | `ipcCall(action, payload, { onProgress })`                        |                                                                                                                                                        |
| `sources/js/theme.js`                 | Тема оформления                                                   | цвета из CSS, один IPC `set-window-chrome`                                                                                                             |
| `sources/js/boot.js`                  | Инициализация + скрытие splash                                    | `SPLASH_HIDE_DELAY_MS=500`, `SPLASH_FADE_MS=260`, `_hideSplash()` в `finally`                                                                          |
| `sources/js/send.js`                  | `runChatRequest` + стриминг                                       | «печатающий» тик, reasoning-gate по `thinking`, `_revealedLen`                                                                                         |
| `sources/js/chat-render.js`           | `_renderPendingBlock`, `_makeStreamingCursor`, `_revealedContent` | `STREAM_RENDER_INTERVAL_MS=40`, `STREAM_REVEAL_CHARS=3`, курсор `\|`, без hljs в полёте, scroll `<pre>`                                                |
| `sources/js/chat-actions.js`          | regenerate (streaming), continue                                  | «печатающий» тик, reasoning-gate, DOM через `updatePendingLog`                                                                                         |
| `sources/js/agent-run.js`             | Оркестратор агента                                                | агент не стримится; `cachedDuplicateReadsTotal` — детектор cached-чтения; `idleStreak` не растёт на чтении для question-задач; метка начала хода `agent-mark-turn` → `turnMarkId` в `agentTurnResult`                          |
| `sources/js/agent-run-guards.js`      | Guard-функции агента                                              | `guardNoProgress` (порог 3 cached-чтений для question-задач); `guardIdleStreak` early-return для question; `guardRepeatedFragments` порог 3            |
| `sources/js/agent-run-queue.js`       | Очередь доп. сообщений пользователя                               |                                                                                                                                                        |
| `sources/js/agent-context.js`         | `buildPriorAgentContext`, `describeLastAction`                    |                                                                                                                                                        |
| `sources/js/agent-ui.js`              | UI агента: карточки действий, рендер тёрна                        | `renderAgentTurn`, `renderActionGroup`, `showActionCard`, `updateCardStatus`, `isWriteAction`, `isMutatingAction`, `revertAgentTurn`                                      |
| `sources/styles/splash.css`           | Splash + плавный переход splash → app                             | `#splash`, `.splash-hide`, `.app` transition, `body.splash-active`, `prefers-reduced-motion`                                                           |
| `sources/styles/chat.css`             | `.streaming-cursor`                                               |                                                                                                                                                        |
| `sources/styles/themes.css`           | `.streaming-cursor` (light)                                       |                                                                                                                                                        |
| `sources/plugins/terminal/frontend/*` | Терминал: секция, логика, стили                                   | копирование вывода, история команд (удаление/очистка), `terminal.css` автономен                                                                        |
| `sources/ai-models/*.js`              | 14 моделей + `index.js`                                           |                                                                                                                                                        |
| `sources/server/tests.test.js`        | Тесты `node --test`                                               |                                                                                                                                    
                                                                                                                             
|
| `.test/smoke.mjs`                     | Smoke-тест «Откатить ход» (9 проверок)                            | запуск: `node .test/smoke.mjs`; импортирует agent-tools напрямую (temp-каталог, без приложения)                                
                                                                                                                             
|

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1150 строк) — только если правим стили.
- `sources/styles/themes.css` (~1150 строк) — только если правим светлую.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если агент.
- `sources/server/tests.test.js` — только если тесты.
