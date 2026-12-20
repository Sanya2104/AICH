# HANDOFF — AICH

> Актуально на: 2026-12-20
> Последняя правка: ai-models как плагины + providerConfigs + тесты + fix regenerate/continue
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
- `callAIWithFallback` в `ai.js` ставит `setCooldown` при реальной
  ошибке запроса. `pingAllProviders` в `ai-providers.js` — нет
  (это чистая диагностика, только пишет `providerHealth`).
- Светлая тема: `.action-result-pre`, `.agent-reasoning`,
  `.agent-card-status` — `background: transparent`.
- **AI-модели** — реестр в `sources/ai-models/*.js` (14 моделей +
  `index.js`). Фабрика `defineOpenAIModel(spec)` — в `ai-compat.js`.
  Новая модель = новый файл + строка в `ai-models/index.js`.
- **Configurable-модели** — `freellmapi` (шлюз). Хранятся в
  `ideSettings.providerConfigs[configurable.key]` (словарь, не плоские
  ключи). `freeLlmApiEnabled`/`freeLlmApiBaseUrl`/`freeLlmApiKey`
  удалены — миграция в `loadIdeSettings()`.
- **`buildAIPayload(extra)`** (`core-helpers.js`) — общий payload для
  AI-вызовов: `disabledProviders`, `providerConfigs`, `preferredProvider`,
  `thinking`. Использовать везде (`send.js`, `chat-actions.js`,
  `agent-run.js`).
- **`_makeAgentSavedContext`** (`agent-run.js`) — единый `savedContext`
  для агентских ответов (`mode: "agent"`). Нужен для «Регенерировать»
  и «Продолжить» без «Контекст потерян».
- **Disabled-модели** в dropdown видны серым, с «(выкл)», некликабельны
  (`.dd-item.disabled`). Configurable без валидного конфига — скрыты
  полностью.
- **`providers-list` IPC** — реестр моделей (без health/cooldown).
  `providers-status` / `providers-ping` — с `providerConfigs`.
- **`AICH.aiProviders`** — кэш `providers-list` на фронте (заполняется
  в `boot.js` ДО `restoreSession()`).

## 3. Архитектура (кратко)

- `sources/server/` — backend: `fs.js`, `ai.js`, `ai-providers.js`,
  `ai-compat.js`, `agent.js`, `agent-tools.js`, `analysis.js`, `ipc.js`,
  `selftest.js`, `window.js`.
- `sources/ai-models/` — реестр моделей: 14 файлов + `index.js`.
- `sources/js/` — frontend (vanilla): `core-*`, `editor*`, `chat*`,
  `agent*`, `sidebar`, `layout`, `shortcuts`, `ide-settings-*`.
- `sources/plugins/` — плагины: git, search, terminal, logcat,
  npm-scripts, md-preview, smali-lang, xml-preview.
- IPC: `window.ipcCall(action, payload)` ↔ `ipc.js registerIpc(action, fn)`.
- Агент: `agent-run.js` (оркестратор) → `agent-ui.js` (рендер) →
  `agent.js` (парсинг JSON) → `agent-tools.js` (исполнение).

## 4. Что сделано в этой ветке разработки

- [2026-12-20] **AI-модели как плагины**: `sources/ai-models/*` (14 моделей +
  `index.js`), фабрика `defineOpenAIModel` (`ai-compat.js`),
  `AI_MODELS` вместо `AI_PROVIDERS` в `config.js`,
  `buildProviderList` клонирует и применяет `applyConfig`,
  `getProviderStatusList` использует `icon + name` (без хардкод-ренейма).
  Модели вызывают `provider.buildRequest` / `provider.parseResponse`.
- [2026-12-20] **`providerConfigs`**: `freellmapi` — configurable-модель
  (`configurable: { key, fields }`, `applyConfig`), раздел «Прокси» удалён
  (форма генерится в inline-панели AI-секции), миграция старых
  `freeLlmApi*` → `providerConfigs.freellmapi` + `disabledProviders`.
  `payload.freeLlmApi` → `payload.providerConfigs` везде.
- [2026-12-20] **`providers-list` IPC** + populate `#modelSelect` в `boot.js`
  (populate до restoreSession). `window.AICH.aiProviders` — кэш.
  `applyProviderVisibility` по `data-configurable` и `isConfigurableReady`.
- [2026-12-20] **`buildAIPayload()`** в `core-helpers.js`, используется в
  `send.js`, `chat-actions.js`, `agent-run.js`.
- [2026-12-20] **Fix continueMessage** для агентских ответов (resume / новая
  задача), **fix regenerateMessage** без `savedContext` (фолбэк по
  предыдущему user-сообщению, агентский ход перезапускается).
  `_makeAgentSavedContext` в `agent-run.js` (4 места).
- [2026-12-20] **Fix делегирования в dropdown**: `initToolbarDropdown`
  использует делегирование на `.dd-menu` (а не навешивает на `.dd-item`),
  поэтому populateModelSelect не теряет обработчики. Плюс keyboard nav
  (ArrowUp/Down/Home/End/Escape).
- [2026-12-20] **Disabled-модели** серым с «(выкл)», некликабельны
  (`.dd-item.disabled` + `pointer-events: none`). «⚙️ не настроено» бейдж
  для configurable без required-полей. Гонка boot: re-render настроек
  после providers-list.
- [2026-12-20] **Дедупликация HTTP-ошибок** в `ai.js` (`reportFailure`).
  **Per-model defaults**: `provider.maxTokens`, `provider.temperature`
  (для chat, не для структурных операций).
- [2026-12-20] **Тесты** `sources/server/tests.test.js` (node --test):
  extractAction, validateActionShape, parseFilePaths, priorityScore,
  truncateByChars, emergencyTruncate, extractThinking, isNetworkError,
  isNetworkHard, selftest реестра AI_MODELS.
- [2026-12-20] **Fix light theme** для `.dd-agent .dd-item.selected`
  (светлые фоны + контрастный текст в `themes.css`).
- [2026-12-20] **Fix regenerate** для агентских ответов (раньше «Контекст
  потерян» — `agent-run.js` не ставил `savedContext`).
- [2026-12-20] **Fix делегирования** `#modelSelect` — выбранная модель
  теперь фиксируется (раньше всегда «Авто»).

## 5. Открытые вопросы / TODO

- [ ] **Стриминг (SSE)** — `capabilities.streaming`, `parseStreamChunk`
      в модели, `onDelta` в `ai.js`. Затрагивает `ai.js`, `ai-providers.js`,
      `send.js`, `agent-run.js`, `chat-render.js`. Большая задача.
- [ ] **Нативный tool-calling** — `capabilities.tools: "native" | "json"`.
      JSON-протокол оставить для слабых/бесплатных.
- [ ] **Фронтенд на ES-модули** — инкрементально (`core-*`, потом остальное).
- [ ] **«Откатить весь ход агента»** — кнопка в `agent-turn`. Нужны
      `agent-ui.js` + `chat-render.js` + `agent-run.js`. Пока нет.
- [ ] **Inline-стили** в `_makeModelConfigPanel` / `renderAISettings` →
      CSS-классы в `settings.css`. Пока оставлены inline.
- [ ] **Разбить `agent-run.js`** (~1200 строк) на фазы, если продолжит
      расти.

## 6. Индекс файлов

| Путь                              | Описание                                                                                                    | Примечание                                                 |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `index.html`                      | Каркас приложения                                                                                           | версии ассетов (сейчас `chat.css?v=30`, `themes.css?v=18`) |
| `sources/server/config.js`        | Константы + промпты                                                                                         | `AI_PROVIDERS` удалён                                      |
| `sources/server/ai-compat.js`     | OpenAI-адаптер + `defineOpenAIModel`                                                                        | новый                                                      |
| `sources/server/ai-providers.js`  | Провайдеры, health, ping                                                                                    | `buildProviderList` из `ai-models`                         |
| `sources/server/ai.js`            | Fallback-цикл, `reportFailure`, `truncateByChars`/`emergencyTruncate`/`extractThinking`                     | экспорт для тестов                                         |
| `sources/server/analysis.js`      | Анализ проекта                                                                                              | `parseFilePaths`/`priorityScore` экспортированы            |
| `sources/server/agent.js`         | Парсинг JSON-действия                                                                                       | `extractAction`/`validateActionShape` экспортированы       |
| `sources/server/ipc.js`           | IPC-роутер                                                                                                  | `providers-list`, `providerConfigs`                        |
| `sources/server/tests.test.js`    | Тесты `node --test`                                                                                         | новый                                                      |
| `sources/ai-models/*.js`          | 14 моделей + `index.js`                                                                                     | реестр                                                     |
| `sources/js/core-helpers.js`      | `buildAIPayload`, `getProviderConfigs`, `isConfigurableReady`                                               |                                                            |
| `sources/js/send.js`              | `runChatRequest` + `buildAIPayload`                                                                         |                                                            |
| `sources/js/chat-actions.js`      | regenerate (с фолбэком), continue (с агентским resume), summarize                                           |                                                            |
| `sources/js/agent-run.js`         | Оркестратор агента                                                                                          | `_makeAgentSavedContext`                                   |
| `sources/js/ide-settings-core.js` | `applyProviderVisibility` (disabled серым), `providerConfigs`                                               |                                                            |
| `sources/js/ide-settings-ui.js`   | AI-секция: «не настроено» бейдж, ⚙️ панель                                                                  |                                                            |
| `sources/js/shortcuts.js`         | `initToolbarDropdown` (делегирование + keyboard), `populateModelSelect`, `updateModelSelectProvidersStatus` |                                                            |
| `sources/js/boot.js`              | providers-list → populate → re-render settings                                                              |                                                            |
| `sources/styles/chat.css`         | `.dd-item.disabled`, `:focus-visible`                                                                       |                                                            |
| `sources/styles/themes.css`       | светлая тема `.dd-agent .selected`                                                                          |                                                            |
| `sources/plugins/*`               | Не трогать без задачи                                                                                       |                                                            |

## 7. Что не присылать без необходимости

- `sources/styles/chat.css` (~1100 строк) — только если правим стили.
- `sources/styles/themes.css` (~1100 строк) — только если правим светлую тему.
- `index.html` (~700 строк) — только если правим разметку/версии.
- Плагины `sources/plugins/*` — только по конкретной задаче.
- `sources/js/agent-ui.js`, `sources/js/agent-run.js` — только если работаем с агентом.
- `sources/server/tests.test.js` — только если работаем с тестами.
