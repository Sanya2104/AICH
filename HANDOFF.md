# HANDOFF — AICH

> Актуально на: 2026-12-21
> Последняя правка: тема/splash/DWM, центрирование окна, терминал (копирование + история)
> Ветка: main

## 1. Что это за проект

AICH — десктопный AI-помощник для анализа и редактирования кода.
WebView2, Node.js 24+, ES-модули. Гибрид IDE + чат + агент с tool-ами.

## 2. Конвенции проекта

- Файлы присылаются целиком, без сокращений.
- Версии ассетов в `index.html`: `foo.css?v=N` — поднимать N при правке.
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
  равно эмитит `reasoningDelta`, но финальный `reasoning` при
  `thinking=false` — `""` (см. `ai.js`). Без гейта блок «💭 Размышления»
  появлялся в стриме и исчезал на финале.
- **Самопроверка (`selftest.js`)** — реестр моделей берёт как
  `AI_MODELS` из `../ai-models/index.js` (не `AI_PROVIDERS` из
  `config.js`). `CORE_ACTIONS` в `checkPlugins` должен совпадать с
  `ipc.js` (включая `register-allowed-path`, `set-window-bg`,
  `set-window-titlebar-color`).
- **Тема между запусками** — `sources/server/theme-store.js`:
  `readSavedTheme(appRoot)`, `saveThemePreference(appRoot, theme)`,
  `injectThemeIntoHtml(html, themeName)`. Хранится в `.data/ui-theme.json`
  (`{ theme: "dark" | "light" }`). `index.html` отдаётся протоколом
  `app://` с инжектом `data-theme` в `<html>` до первой отрисовки —
  вспышки темы нет; inline-скрипта в `index.html` нет.
- **Сплэш и старт окна** — `window.js`: окно создаётся `visible:false`,
  `win.setTheme(Theme.Dark/Light)`; webview — `url:"about:blank"`, сразу
  `setBackgroundColor` и `setTheme`; затем `loadHtml(splash)` → `win.show()`
  → через 200 мс `loadUrl("app://localhost/index.html?t=…")`.
  `win.center()` до показа. Splash-цвета — `SPLASH_COLORS` (dark/light),
  логотип — `icon.ico` как data-URL (fallback 🤖).
- **`createApp()`** возвращает `{ app, webview, appRoot }` (без `win`);
  `registerIpcHandlers(webview, appRoot)` — без `win`.
- **Заголовок/рамка Windows (DWM)** — `window.js`: долгоживущий
  PowerShell-воркер (`startPsWorker`, `WinDwmHelper`), HWND ищется по PID
  через `EnumWindows` (кэшируется), команды через stdin; экспорт
  `setTitleBarColor(r,g,b,br,bg,bb,dark)`. Атрибуты: 35 (`CAPTION_COLOR`),
  34 (`BORDER_COLOR`), 20/19 (`USE_IMMERSIVE_DARK_MODE`). `#252526` на
  Windows 11; на Windows 10 применится только системный тёмный/светлый.
- **Синхронизация окна с темой** — `theme.js`: `WINDOW_BG` /
  `TITLEBAR_COLOR` + `_syncWindowChrome(effective)` в `applyTheme()`;
  шлёт IPC `set-window-bg` и `set-window-titlebar-color` (ошибки —
  `console.warn`). `set-window-titlebar-color` дополнительно пишет
  `saveThemePreference` (тема для следующего splash).
- **Иконка** — `parseIco` в `window.js` поддерживает PNG-embedded ICO
  (через `zlib.inflateSync` + `decodePngToRgba`) и BMP 32bpp; высота BMP
  в ICO (`biHeight = 2 × высота`) определяется корректно.
- **Терминал (плагин)** — `sources/plugins/terminal/frontend/{section.html,index.js,terminal.css}`;
  `terminal.css` автономен (тёмная/светлая внутри). Кнопки в
  `.terminal-actions`: История (`#terminalHistoryBtn`), Копировать
  (`#terminalCopyBtn`), Очистить (`#terminalClearBtn`). Панель истории
  `#terminalHistoryPanel` / `#terminalHistoryList`; клик по команде
  вставляет в поле, `✕` удаляет, «Очистить всё» — всю историю; закрытие
  по клику вне и Esc. История — `localStorage` `aich.terminalHistory.v1`
  (до 100).

## 3. Архитектура (кратко)

- `sources/server/` — backend: `fs.js`, `ai.js`, `ai-providers.js`,
  `ai-compat.js`, `agent.js`, `agent-tools.js`, `analysis.js`, `ipc.js`,
  `selftest.js`, `window.js`, `theme-store.js`.
- `sources/ai-models/` — реестр: 14 файлов + `index.js`.
- `sources/js/` — frontend (vanilla): `core-*`, `editor*`, `chat*`,
  `agent*`, `sidebar`, `layout`, `shortcuts`, `ide-settings-*`, `theme.js`.
- `sources/plugins/` — плагины (в т.ч. `terminal`).
- IPC: `window.ipcCall(action, payload, opts)` ↔ `ipc.js`.
- Агент: `agent-run.js` → `agent-ui.js` → `agent.js` → `agent-tools.js`.

## 4. Что сделано в этой ветке разработки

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
- [ ] **Серверный reasoning-gate**: `tryProviderStream` в `ai.js` всё ещё
      эмитит `reasoningDelta` при `thinking=false` (клиент теперь
      отфильтровывает сам). Можно не эмитить — чище и меньше трафика.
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

## 6. Индекс файлов

| Путь                                  | Описание                                                          | Примечание                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `index.html`                          | Каркас приложения                                                 | `chat.css?v=34`, `themes.css?v=19`, `chat-render?v=13`, `chat-actions?v=11`, `send?v=18`, `theme.js?v=6` |
| `sources/server/window.js`            | Окно, протокол `app://`, WebView2, splash, DWM-воркер             | `createApp()`, `setTitleBarColor`, `SPLASH_COLORS`, `parseIco` (PNG+BMP)                                 |
| `sources/server/theme-store.js`       | Хранилище темы (`.data/ui-theme.json`)                            | `readSavedTheme`, `saveThemePreference`, `injectThemeIntoHtml`                                           |
| `sources/server/ai-compat.js`         | OpenAI-адаптер + `defineOpenAIModel` + stream                     |                                                                                                          |
| `sources/server/ai-providers.js`      | Провайдеры, `requestUrlStream`                                    |                                                                                                          |
| `sources/server/ai.js`                | Fallback-цикл, `tryProviderStream`                                | стриминг только при `!thinking`; `reasoningDelta` эмитится всегда                                        |
| `sources/server/analysis.js`          | Анализ проекта                                                    | финальный `callAI` — stream                                                                              |
| `sources/server/ipc.js`               | IPC-роутер                                                        | `stream:true` → `progress("stream", delta)`; `set-window-bg`, `set-window-titlebar-color`                |
| `sources/server/selftest.js`          | Самопроверка (headless)                                           | `AI_MODELS` из реестра; `CORE_ACTIONS` синхронно с `ipc.js`                                              |
| `sources/js/core-ipc.js`              | `ipcCall(action, payload, { onProgress })`                        |                                                                                                          |
| `sources/js/theme.js`                 | Тема оформления                                                   | `applyTheme` + `_syncWindowChrome` (IPC `set-window-bg`, `set-window-titlebar-color`)                    |
| `sources/js/send.js`                  | `runChatRequest` + стриминг                                       | «печатающий» тик, reasoning-gate по `thinking`, `_revealedLen`                                           |
| `sources/js/chat-render.js`           | `_renderPendingBlock`, `_makeStreamingCursor`, `_revealedContent` | `STREAM_RENDER_INTERVAL_MS=40`, `STREAM_REVEAL_CHARS=3`, курсор `\|`, без hljs в полёте, scroll `<pre>`  |
| `sources/js/chat-actions.js`          | regenerate (streaming), continue                                  | «печатающий» тик, reasoning-gate, DOM через `updatePendingLog`                                           |
| `sources/js/agent-run.js`             | Оркестратор агента                                                | агент не стримится                                                                                       |
| `sources/styles/chat.css`             | `.streaming-cursor`                                               |                                                                                                          |
| `sources/styles/themes.css`           | `.streaming-cursor` (light)                                       |                                                                                                          |
| `sources/plugins/terminal/frontend/*` | Терминал: секция, логика, стили                                   | копирование вывода, история команд (удаление/очистка), `terminal.css` автономен                          |
| `sources/ai-models/*.js`              | 14 моделей + `index.js`                                           |                                                                                                          |
| `sources/server/tests.test.js`        | Тесты `node --test`                                               |                                                                                                          |

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1150 строк) — только если правим стили.
- `sources/styles/themes.css` (~1150 строк) — только если правим светлую.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если агент.
- `sources/server/tests.test.js` — только если тесты.
