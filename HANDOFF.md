# HANDOFF — AICH

> Актуально на: 2026-12-22
> Последняя правка: актуализация детектора кэша агента (порог 6, локальный fileReadCount)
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
- [ ] **Нативный tool-calling** — `capabilities.tools: "native" | "json"`.
- [ ] **Фронтенд на ES-модули** — инкрементально.
- [ ] **«Откатить весь ход агента»** — кнопка в `agent-turn`, откатывает
      `changedFiles` через существующий `revert_file`. Нужны `agent-tools.js`
      (batch API), `agent-ui.js` (кнопка), `agent-run.js` (changedFiles в
      конце хода — уже есть в `agentRunState`, но при удачном done не
      сохраняется — можно взять из `ctx.changedFiles` в момент done).
- [ ] **Inline-стили** `_makeModelConfigPanel` / `renderAISettings` →
      CSS-классы в `settings.css`.
- [ ] **Разбить `agent-run.js`** (~1200 строк) на фазы, если продолжит расти.
- [ ] **Опечатка в `isDuplicateReadExec` (agent-run.js)** —
      регекс `"уже прочитан в этом сеансе"` не совпадает с серверным
      `"уже был прочитан в этой сессии"`. Из-за этого error-ветка
      повторного чтения никогда не срабатывает. Требует `agent-tools.js`
      (уточнить точную формулировку) + правку регекса. Пока обходимся
      детектором cached-чтения в ok-ветке (см. запись от 2026-12-21).
- [ ] **Серверный `read_file` при повторном чтении** — было бы чище
      возвращать error вместо `ok` + предупреждение. Тогда сработает
      существующая error-ветка (после фикса регекса). Требует
      `agent-tools.js` + `agent.js` (парсинг ошибки).

## 6. Индекс файлов

| Путь                                  | Описание                                                          | Примечание                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.html`                          | Каркас приложения + splash-разметка                               | `splash.css?v=1` (последний), `chat.css?v=34`, `themes.css?v=19`, `chat-render?v=13`, `chat-actions?v=11`, `send?v=18`, `theme.js?v=7`, `boot.js?v=20` |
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
| `sources/js/agent-run.js`             | Оркестратор агента                                                | агент не стримится; `cachedDuplicateReadsTotal` — детектор cached-чтения; `idleStreak` не растёт на чтении для question-задач                          |
| `sources/js/agent-run-guards.js`      | Guard-функции агента                                              | `guardNoProgress` (порог 3 cached-чтений для question-задач); `guardIdleStreak` early-return для question; `guardRepeatedFragments` порог 3            |
| `sources/js/agent-run-queue.js`       | Очередь доп. сообщений пользователя                               |                                                                                                                                                        |
| `sources/js/agent-context.js`         | `buildPriorAgentContext`, `describeLastAction`                    |                                                                                                                                                        |
| `sources/js/agent-ui.js`              | UI агента: карточки действий, рендер тёрна                        | `renderAgentTurn`, `renderActionGroup`, `showActionCard`, `updateCardStatus`, `isWriteAction`, `isMutatingAction`                                      |
| `sources/styles/splash.css`           | Splash + плавный переход splash → app                             | `#splash`, `.splash-hide`, `.app` transition, `body.splash-active`, `prefers-reduced-motion`                                                           |
| `sources/styles/chat.css`             | `.streaming-cursor`                                               |                                                                                                                                                        |
| `sources/styles/themes.css`           | `.streaming-cursor` (light)                                       |                                                                                                                                                        |
| `sources/plugins/terminal/frontend/*` | Терминал: секция, логика, стили                                   | копирование вывода, история команд (удаление/очистка), `terminal.css` автономен                                                                        |
| `sources/ai-models/*.js`              | 14 моделей + `index.js`                                           |                                                                                                                                                        |
| `sources/server/tests.test.js`        | Тесты `node --test`                                               |                                                                                                                                                        |

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1150 строк) — только если правим стили.
- `sources/styles/themes.css` (~1150 строк) — только если правим светлую.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если агент.
- `sources/server/tests.test.js` — только если тесты.
