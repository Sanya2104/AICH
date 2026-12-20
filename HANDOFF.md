# HANDOFF — AICH

> Актуально на: 2026-12-20
> Последняя правка: фикс самопроверки (AI_MODELS вместо AI_PROVIDERS)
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
  `ipc.js` (включая `register-allowed-path`).

## 3. Архитектура (кратко)

- `sources/server/` — backend: `fs.js`, `ai.js`, `ai-providers.js`,
  `ai-compat.js`, `agent.js`, `agent-tools.js`, `analysis.js`, `ipc.js`,
  `selftest.js`, `window.js`.
- `sources/ai-models/` — реестр: 14 файлов + `index.js`.
- `sources/js/` — frontend (vanilla): `core-*`, `editor*`, `chat*`,
  `agent*`, `sidebar`, `layout`, `shortcuts`, `ide-settings-*`.
- `sources/plugins/` — плагины.
- IPC: `window.ipcCall(action, payload, opts)` ↔ `ipc.js`.
- Агент: `agent-run.js` → `agent-ui.js` → `agent.js` → `agent-tools.js`.

## 4. Что сделано в этой ветке разработки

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

| Путь                             | Описание                                                          | Примечание                                                                                              |
| -------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `index.html`                     | Каркас приложения                                                 | `chat.css?v=31`, `themes.css?v=19`, `chat-render?v=12`, `chat-actions?v=10`, `send?v=16`                |
| `sources/server/ai-compat.js`    | OpenAI-адаптер + `defineOpenAIModel` + stream                     |                                                                                                         |
| `sources/server/ai-providers.js` | Провайдеры, `requestUrlStream`                                    |                                                                                                         |
| `sources/server/ai.js`           | Fallback-цикл, `tryProviderStream`                                | стриминг только при `!thinking`; `reasoningDelta` эмитится всегда                                       |
| `sources/server/analysis.js`     | Анализ проекта                                                    | финальный `callAI` — stream                                                                             |
| `sources/server/ipc.js`          | IPC-роутер                                                        | `stream:true` → `progress("stream", delta)`                                                             |
| `sources/server/selftest.js`     | Самопроверка (headless)                                           | `AI_MODELS` из реестра; `CORE_ACTIONS` синхронно с `ipc.js`                                             |
| `sources/js/core-ipc.js`         | `ipcCall(action, payload, { onProgress })`                        |                                                                                                         |
| `sources/js/send.js`             | `runChatRequest` + стриминг                                       | «печатающий» тик, reasoning-gate по `thinking`, `_revealedLen`                                          |
| `sources/js/chat-render.js`      | `_renderPendingBlock`, `_makeStreamingCursor`, `_revealedContent` | `STREAM_RENDER_INTERVAL_MS=40`, `STREAM_REVEAL_CHARS=3`, курсор `\|`, без hljs в полёте, scroll `<pre>` |
| `sources/js/chat-actions.js`     | regenerate (streaming), continue                                  | «печатающий» тик, reasoning-gate, DOM через `updatePendingLog`                                          |
| `sources/js/agent-run.js`        | Оркестратор агента                                                | агент не стримится                                                                                      |
| `sources/styles/chat.css`        | `.streaming-cursor`                                               |                                                                                                         |
| `sources/styles/themes.css`      | `.streaming-cursor` (light)                                       |                                                                                                         |
| `sources/ai-models/*.js`         | 14 моделей + `index.js`                                           |                                                                                                         |
| `sources/server/tests.test.js`   | Тесты `node --test`                                               |                                                                                                         |

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1150 строк) — только если правим стили.
- `sources/styles/themes.css` (~1150 строк) — только если правим светлую.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если агент.
- `sources/server/tests.test.js` — только если тесты.
