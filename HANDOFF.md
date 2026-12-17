# HANDOFF — AICH

> Актуально на: <YYYY-MM-DD>
> Последняя правка: агент-ответ (компактный вид + fullText под спойлером), светлая тема
> Ветка: <main / feature/...>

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
- `callAIWithFallback` в `ai.js` ставит `setCooldown` при реальной
  ошибке запроса. `pingAllProviders` в `ai-providers.js` — нет
  (это чистая диагностика, только пишет `providerHealth`).
- Светлая тема: `.action-result-pre`, `.agent-reasoning`,
  `.agent-card-status` — `background: transparent`.

## 3. Архитектура (кратко)

- `sources/server/` — backend: `fs.js`, `ai.js`, `ai-providers.js`,
  `agent.js`, `agent-tools.js`, `analysis.js`, `ipc.js`, `selftest.js`,
  `window.js`.
- `sources/js/` — frontend (vanilla): `core-*`, `editor*`, `chat*`,
  `agent*`, `sidebar`, `layout`, `shortcuts`, `ide-settings-*`.
- `sources/plugins/` — плагины: git, search, terminal, logcat,
  npm-scripts, md-preview, smali-lang, xml-preview.
- IPC: `window.ipcCall(action, payload)` ↔ `ipc.js registerIpc(action, fn)`.
- Агент: `agent-run.js` (оркестратор) → `agent-ui.js` (рендер) →
  `agent.js` (парсинг JSON) → `agent-tools.js` (исполнение).

## 4. Что сделано в этой ветке разработки

- [<date>] Кнопка ↻ в «Статус ИИ» (index.html, chat.css, themes.css, shortcuts.js).
- [<date>] Пинг моделей без cooldown (`ai-providers.js` → `pingAllProviders`).
- [<date>] Бейдж в рельсе «ИИ» при завершении любого запроса + пульсирующая
  точка «ИИ работает» (`core-state.js`, `chat.js`, `send.js`, `chat-actions.js`).
- [<date>] npm-scripts: панель не моргает при `onFilesChanged`
  (`plugins/npm-scripts/frontend/index.js`).
- [<date>] Компактный вид агент-ответа: группы действий, спойлеры
  (`agent-ui.js`, `chat-render.js`, `chat.css`, `themes.css`).
- [<date>] Под спойлером — реальный контент (`agent-run.js` → `fullText`,
  `agent-ui.js` → `_extractReadFileContent`).
- [<date>] Светлая тема: `<pre>` под спойлером — transparent на сером фоне.

## 5. Открытые вопросы / TODO

- [ ] <дописать>
- [ ] <дописать>

## 6. Индекс файлов

| Путь | Описание | Примечание |
|---|---|---|
| `index.html` | Каркас приложения | версии ассетов (сейчас `chat.css?v=29`, `themes.css?v=17`) |
| `sources/js/shortcuts.js` | Пинг/статус провайдеров, логи ИИ, поллинг | |
| `sources/js/core-state.js` | Состояние, бейдж, `setAgentRailRunning` | |
| `sources/js/chat.js` | `setBusy`, отмена, selftest UI | |
| `sources/js/send.js` | `runChatRequest` (+ бейдж), `sendMessage` | |
| `sources/js/chat-actions.js` | regenerate/continue/summarize (+ бейдж) | |
| `sources/js/chat-render.js` | Сборка тёрна агента + рендер сообщений | |
| `sources/js/agent-ui.js` | Компактный рендер агент-ответа | большой |
| `sources/js/agent-run.js` | Цикл агента, `fullText` | большой |
| `sources/styles/chat.css` | Стили чата + агент-ответа | ~1000 строк, не слать без задачи |
| `sources/styles/themes.css` | Светлая тема | ~1000 строк, не слать без задачи |
| `sources/server/ai-providers.js` | Провайдеры, ping без cooldown | |
| `sources/server/ai.js` | Fallback-цикл (cooldown остаётся) | |
| `sources/server/agent.js` | Парсинг JSON-действия | |
| `sources/server/agent-tools.js` | read/recall/grep/patch/write/shell/selftest | |
| `sources/server/config.js` | Константы + `AGENT_SYSTEM_PROMPT` | |
| `sources/plugins/npm-scripts/frontend/index.js` | Панель npm-скриптов | |
| `sources/plugins/*` (git, search, terminal, logcat, md-preview, smali-lang, xml-preview) | Не трогать без задачи | |

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1000 строк) — только если правим стили.
- `sources/styles/themes.css` (~1000 строк) — только если правим светлую тему.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если работаем с агентом.