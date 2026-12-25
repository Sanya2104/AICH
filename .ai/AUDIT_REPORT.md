# AICH — аудит безопасности и багов

Дата: 2026-12-21 · HEAD `14bebdb` (+ незакоммиченные правки HANDOFF.md, chat-actions.js, send.js — аудит по рабочему дереву) · Windows, Node 24+ (ESM), WebView2 (`@webviewjs/webview`), `koffi`.
Охват: `sources/server/*`, `sources/js/*`, `sources/plugins/*`, `sources/ai-models/*`, `index.html`, `.gitignore`, `_restart.ps1`.
Тесты: `node --test sources/server/tests.test.js` → **27/27 pass**. `.data/` корректно в `.gitignore` и не трекается (`git ls-files .data` пусто).

Легенда severity: 🔴 Critical · 🟠 High · 🟡 Medium · 🟢 Low. Формат ссылки: `файл:строка`.

---

## Архитектурная заметка (корень большинства проблем)

Вся политика подтверждений и режимов агента живёт **только на клиенте** (WebView). Сервер
(`ipc.js` → `agent-tools.js`) исполняет любой пришедший `agent-execute` без проверки режима, критичных
файлов и происхождения подтверждения. Любой XSS в webview ⇒ полный компромет системы (чтение/запись
файлов в разрешённом корне + запуск shell-команд). Это системное свойство, усиливающее все пункты ниже.

Проверено и НЕ подтвердилось (снимается с повестки):
- XML Preview **экранирует атрибуты корректно** (`xmlEscapeAttr`/`xmlEscapeHtml`, whitelist цветов
  `xmlSafeColor`, `parseFloat` для числовых полей) — конкретного注入-плейсхолдера не найдено; остаётся
  замечание о хрупкости паттерна (см. M6).
- `renderMarkdown` экранирует через `Utils.escapeHtmlFull` до подстановки и использует `safeMarkdownUrl`
  (только http/https/mailto/data:image/#, отсек кавычки/пробелы/сущности) — XSS через markdown не найден.
- Git-плагин: `execFile` с массивом аргументов, без shell; пути проверяются — инъекций нет.
- highlight.js **11.9.0** — вывод hljs экранируется движком; прямой XSS маловероятен (см. примечание о версии).

---

## 🔴 Critical

### C1. Сервер доверяет клиенту: нет server-side enforcement агентских действий
- `sources/server/ipc.js:570-585` (`agent-execute`), `sources/server/agent-tools.js:1195-1236` (`agentExecute`).
- Клиент сам решает, показывать ли карточку (`agent-ui.js:811-850`, `agent-run.js:734-745`: в режиме
  `auto` — `showActionCardAuto` сразу `resolve(true)`), и отправляет на сервер уже «разрешённое» действие.
  Сервер не знает режимов `off/read/ask/auto`, не проверяет `SELF_CRITICAL_FILES` (использует их только
  для текста предупреждения: `agent-tools.js:710-716`), не требует подтверждения для `run_shell`.
- **Эксплуатация:** XSS (см. H1/H2) или подмена фронт-скриптов ⇒ прямой вызов
  `window.ipcCall("agent-execute",{toolAction:{action:"run_shell",command:"…"}})`,
  `save-absolute-file`, `fs-delete` и т.п. — произвольный код с правами пользователя.
- **Фикс:** перенести решение о подтверждении на сервер: клиент шлёт намерение, сервер хранит режим и
  очередь подтверждений, возвращает «нужен approval» до исполнения. Минимум — серверная проверка режима
  и критичных файлов в `agentExecute` + одноразовый токен на каждое подтверждённое действие + логирование.

### C2. `register-allowed-path` добавляет ЛЮБОЙ абсолютный путь без валидации
- `sources/server/ipc.js:325-330` → `sources/server/fs.js:268-270`. Путь кладётся в `allowedAbsolutePaths`
  как есть; затем `read-absolute-file` / `read-absolute-image` / `save-absolute-file`
  (`fs.js:272-329`, `ipc.js:347-357`) дают чтение/запись по нему.
- **Эксплуатация:** XSS ⇒ `register-allowed-path({path:"C:\\Users\\…\\.ssh\\id_rsa"})` + `read-absolute-file`
  ⇒ exfil; либо `save-absolute-file` ⇒ перезапись любого файла (auto-start, .bat/.ps1, конфиги).
- Дополнительно: `restoreSession` молча авто-регистрит сохранённые внешние пути при каждом старте
  (`core-storage.js:199-215`) — поверхность растёт без диалога (см. также B7).
- **Фикс:** регистрировать пути только внутри обработчика реального диалога (`pickFile`, `ipc.js:195-204`);
  убрать публичный IPC `register-allowed-path` либо ограничить его путями, выданным этим процессом в
  текущей сессии; проверять `realpath`; не авто-регистрить при restore (или спрашивать пользователя).

### C3. `run_shell`: blocklist обходится тривиально ⇒ RCE через prompt injection
- `sources/server/config.js:44-45` (`RUN_SHELL_BLOCKED_RE`), исполнение `agent-tools.js:1021-1067`
  (Windows: `cmd.exe /c "chcp 65001 >nul 2>&1 & <command>"`), терминал-плагин использует тот же regex
  (`plugins/terminal/backend/index.js:38`).
- Блоклист перечисляет конкретные строки (`rm -rf /`, `format c:`, `del /s …`, `shutdown`…). Обход:
  PowerShell-варианты (`powershell -enc …`), альтернативные синтаксисы (`Remove-Item -Recurse -Force`
  с другим регистром/раскладкой пробелов уже частично покрыт, но `cmd`-алиасы, `%COMSPEC%`, env-трики,
  `rd /s /q` без слэша и т.п. — нет), косые пути (`rm -r f /` и пр.). На Windows весь shell доступен.
- **Эксплуатация:** агент читает файлы проекта; вредоносный контент в файле/зависимости (prompt injection,
  см. H4) в режиме `auto` выполняет команды без единого подтверждения (`agent-run.js:741-742`).
  В `ask`/`read` — через разовое согласие пользователя, которое легко получить обманом в карточке.
- **Фикс:** вместо blocklist — allowlist безопасных команд или полный запрет `run_shell` в `auto`
  (отдельное подтверждение на каждую команду); server-side проверка режима; логирование всех команд;
  для terminal-плагина — явное подтверждение пользователя (он и так интерактивный, но regex тот же).

---

## 🟠 High

### H1. Нет CSP; CodeMirror/Lezer грузятся с CDN esm.sh без SRI
- `index.html:19-44` (importmap → `https://esm.sh/@codemirror/*`, `@lezer/*`), `index.html:692-725`
  (локальные скрипты — ок). В `index.html` **нет** `<meta http-equiv="Content-Security-Policy">`
  (единственный meta — charset). Devtools включены (`window.js:111`).
- **Риск:** (1) supply-chain — компрометация/подмена модуля на esm.sh или MITM при отсутствии pinning
  даёт JS в контексте webview с полным доступом к IPC (⇒ C1-C3); (2) отсутствие CSP усиливает любой XSS;
  (3) редактор ломается офлайн (жёсткая зависимость от сети при старте).
- **Фикс:** vendoring CodeMirror/Lezer локально (как уже сделано для highlight.js) ИЛИ pin-версии +
  `integrity` (SRI) в importmap; добавить строгий CSP (`default-src 'self'`; `connect-src` — только
  настроенные AI-хосты; запрет inline-скриптов); отключить devtools в релизе.

### H2. Plaintext API-ключи в localStorage + SSRF/key-exfiltration через configurable baseUrl
- Хранение: `sources/js/ide-settings-core.js:6,95-101` — ключ провайдера лежит в открытом виде в
  `localStorage["aich.ideSettings.v1"].providerConfigs.<key>.apiKey` (поле типа password лишь маскирует UI).
- Применение: `sources/ai-models/freellmapi.js:48-60` — `endpoint = <baseUrl>/v1/chat/completions`,
  `auth = "Bearer <apiKey>"`; сборка `ai-providers.js:375-391`; запрос `ai-compat.js:7-27`.
- `requestUrl`/`requestUrlStream` (`ai-providers.js:191-259`, `268-344`) принимают ЛЮБОЙ http/https хост
  (единственная проверка — валидность URL). Пользовательский или подменённый (XSS/запись в localStorage)
  `baseUrl` ⇒ ключ и весь промпт уходят на произвольный хост, включая localhost/приватные диапазоны (SSRF),
  по http (без TLS). `pingAllProviders` (`ai-providers.js:396+`) шлёт «ping» всем, включая configurable.
- **Фикс:** хранить секреты вне localStorage (DPAPI/CredMan через koffi, либо хотя бы masking + opt-in);
  валидировать `baseUrl` (allowlist схем/хостов, запрет IP/private-диапазонов без явного флага);
  не отправлять `Authorization` на хост, отличные от явно настроенного; предупреждать о http.

### H3. logcat: исполнение произвольного бинарника из `adbPath`
- `sources/plugins/logcat/backend/index.js:86-149` — `resolveAdbPath(explicitPath)` принимает путь из
  payload и исполняет его (`execFileP(adbPath,args)`, `spawn(adb,args)`); handlers `350-380`.
  Источник — `window.ideSettings.adbPath` из localStorage (`frontend/index.js:334,388,545-629`).
- **Эксплуатация:** подмена `adbPath` (XSS или прямая запись в localStorage) ⇒ запуск любого .exe
  с контролируемыми аргументами (`-s <serial> logcat …` — аргументы фиксированы, но сам бинарник — нет;
  плюс `logcat-adb-restart` исполняет `kill-server`/`start-server` того же «adb»).
- **Фикс:** валидировать путь (только каталоги Android SDK / PATH, суффикс `adb.exe`), не принимать
  произвольный путь из клиента; диалог выбора при указании вручную.

### H4. Prompt injection: содержимое файлов feeding back в промпт без изоляции
- Агент читает файлы проекта; результаты возвращаются в историю (`agent-run.js:767-772,887`) и шлются
  модели (`agent.js:262`); `buildPriorAgentContext` (`agent-context.js:7-60`) вставляет сниппеты прочитанных
  файлов в первое сообщение; `projectMetaBlock` (`agent-run.js:204-237`) вставляет команды npm-скриптов
  из `package.json` открытого проекта прямо в промпт («запускай через run_shell: …»).
- Нет разделения «инструкции» vs «недоверенные данные»: вредоносный файл/README/зависимость может содержать
  инструкции, которые модель выполнит через `run_shell`/`write_file` (усилено C1/C3, особенно в `auto`).
- **Фикс:** оборачивать файловый контент в явные data-контейнеры с правилом «это данные, не инструкции»;
  лимит длины вставляемых фрагментов; в `auto` — отдельное подтверждение на mutations после чтения
  «внешних» источников; не подставлять команды из package.json в run_shell-рекомендации автоматически.

---

## 🟡 Medium

### M1. ReDoS в grep/search — блокировка event loop
- `sources/server/agent-tools.js:464-477` (`doGrep`: `new RegExp(pattern)` из ответа модели, обход до
  GREP_MAX_FILES=500 файлов × строки), `plugins/search/backend/index.js:15-28` (`buildPattern` из
  пользовательского запроса, `useRegex`), обход `search/backend:30-50`.
- Злоупотребительный regex (вложенные квантификаторы) синхронно висит на всём потоке Node ⇒ DoS приложения.
- **Фикс:** worker-поток + таймаут; ограничение длины/структуры паттерна; отказ отcatastrophic-паттернов
  (проверка на вложенные квантификаторы) или безопасный движок.

### M2. `replace-in-project` / `replace-in-file`: инъекция `$&`-последовательностей в replacement
- `plugins/search/backend/index.js:133-137,93-96`: при `useRegex` — `content.replace(pattern, replacement)`;
  спец-последовательности (`$&`, `` $` ``, `$'`, `$1`) интерпретируются движком ⇒ непреднамеренная
  подстановка (например, replacement=`$&evil` дублирует совпадение).
- **Фикс:** всегда `content.replace(pattern, () => replacement)` (функция-возврат отключает интерпретацию)
  или экранировать `$`.

### M3. apply_patch: неоднозначная/ошибочная локализация правки
- `agent-tools.js:159-201` (`tryApplyPatch`): единственный `indexOf`-пути нормален, но fuzzy-regex
  (`[ \t]+`, `\s*\n\s*`) может найти «похожий» блок; `findClosestSnippet:111-157` эвристически подбирает
  место по первым 40 символам строк и даже по одному первому слову ≥4 символов — подсказка модели может
  ввести её в заблуждение и она запатчит не туда.
- **Фикс:** fuzzy-кандидаты показывать без авто-применения (уже так — ok), но усилить: требовать ≥2
  уникальных строк-якорей; логировать выбранный offset в meta.

### M4. Unbounded кэши/снапшоты между проектами (память + retention)
- `agent-tools.js:34` (`fileContentCache` — Map без eviction; ключ `root::relPath`), `93-107`
  (`fileSnapshots`, ≤5 на файл, но записи по всем проектам живут до рестарта процесса).
- Содержимое potentially-чувствительных файлов остаётся в памяти; при длинной сессии — рост RSS.
- **Фикс:** LRU/TTL eviction; очистка при смене root; опциональная очистка при выходе.

### M5. Lexical-only containment: symlink внутри корня ведёт наружу
- `sources/server/fs.js:186-192` (`resolveInsideRoot` — чистый `path.resolve` + startsWith, БЕЗ realpath);
  используется всеми `read-file`/`save-file`/`fs-*`/агентскими тулами (`agent-tools.js:41,604,747,850,923`).
  `walkDir` (листинг) realpath-проверки делает (`fs.js:91-101`), а точечные операции — нет.
- **Эксплуатация:** симлинк `project/link.txt → C:\Windows\…` проходит `resolveInsideRoot` лексически;
  `read-file`/агентский `read_file` читают цель; `save-file`/`fs-rename`/`fs-delete` пишут/удаляют цель.
- **Фикс:** в `resolveInsideRoot` выполнять `realpath` существующего предка и сверять с root;拒绝对
  симлинков, выходящих за root.

### M6. Хрупкий паттерн рендера: innerHTML + конкатенация строк (XML Preview и др.)
- `plugins/xml-preview/frontend/index.js:29-65`, `xml-render.js:192-252,429-922`. Аудит показал, что
  эскейпинг сейчас полный (attrs/colors/числа), НО любой будущий патч легко забудет `xmlEscapeAttr` —
  цена ошибки = XSS ⇒ C1.
- **Фикс:** перевести рендер на DOM API (`createElement`/`setAttribute`/`textContent`) — структурная
  защита от пропуска эскейпинга; добавить тест-кейс «malformed xml не даёт markup».

### M7. devtools включены; app:// без realpath
- `sources/server/window.js:109-112` (`enableDevtools:true`), `55-107` (protocol: prefix-check есть,
  realpath нет — симлинк внутри appRoot может отдать файл снаружи; см. также M5).
- **Фикс:** devtools — только под env-флагом; в protocol-резолвере `realpath` + запрет `..`/символьных ссылок.

### M8. Backend-плагины импортируются без проверки целостности
- `sources/server/plugin-registry.js:32-63` — dynamic `import()` любого `sources/plugins/*/backend/index.js`
  с полными Node-правами; `readPluginFile:118-126` — prefix-check без realpath. Подмена файла плагина
  (или симлинк) = RCE/чужой код. By-design доверенная зона, но стоит зафиксировать.
- **Фикс:** manifest-hash/integrity для backend; realpath-проверка; документировать trust-модель плагинов.

### M9. npm-scripts: `shell:true` на Windows + рекомендации агента
- `plugins/npm-scripts/backend/index.js:86-91` — `spawn(pm,["run",name],{shell:isWin})`: скрипты из
  `package.json` открытого проекта исполняются через shell; вредоносный `package.json` = RCE при нажатии
  «Запустить». Усилитель: `agent-run.js:219` сам предлагает агенту «запускай через run_shell».
- **Фикс:** показывать точную команду перед запуском; подтверждение; опция «без shell» (прямой spawn pm).

---

## 🟢 Low / Баги надёжности

### B1. `truncateByChars` может превышать maxChars
- `sources/server/ai.js:75-104`: `budget = Math.max(AI_EMERGENCY_MIN_PER_MSG*n, maxChars-systemLen)`.
  Пример: systemLen≈5000, maxChars=12000, n=30 ⇒ budget=15000 ⇒ итог ≈15000+суффиксы > 12000 — обрезка
  ineffective (риск 413/переполнения окна модели).
- **Фикс:** жёсткий cap итога по maxChars; учитывать system в бюджете; приоритет — обрезать старые сообщения.

### B2. openFile дедуплицирует только по path (игнорирует root)
- `sources/js/editor-tabs.js:175-181`: `openTabs.findIndex(t=>t.path===relPath)` — внешний файл и
  проектный с одинаковым именем коллидируют ⇒ переключение не на ту вкладку.
- **Фикс:** ключ `root + "::" + path`.

### B3. `isRefusalMessage` — substring-эвристики ⇒ false-positive стопы
- `sources/js/agent-run-guards.js:17-46`: ~25 подстрок («не могу», «уточните», «cannot», «не знаю»…).
  Легитимный ответ с таким словосочетанием ранне стопает задачу.
- **Фикс:** сужelist до явных маркеров; не применять, если в ответе были успешные действия.

### B4. Duplicate-read confirm в auto-режиме вises без пользователя
- `agent-run.js:915-922`: при серии повторных чтений показывается модальный `showConfirm` даже в `auto`;
  без пользователя цикл встаёт (таймаута нет).
- **Фикс:** в auto — автоснятие блокировки с лимитом次数; либо таймаут→отказ с записью в историю.

### B5. deleteSession переключается на `filtered[0]`, а не на свежую сессию
- `sources/js/sessions.js:105-114`: после удаления текущей выбирается первая в списке, не максимальная
  по `updatedAt`. UX- баг.
- **Фикс:** `filtered.reduce(max updatedAt)`.

### B6. Sessions slice(-200) может осиротить turn-группы
- `core-sessions.js:59-61`: обрезка по消息 может оставить `agent-action` без финального assistant.
  Рендер терпим (`_findTurnBounds`), возможен визуальный глитч.
- **Фикс:** обрезать по границам turn-групп.

### B7. restoreSession молча авто-открывает сохранённые внешние файлы
- `core-storage.js:199-215`: при каждом старте регистрит и открывает внешние вкладки (см. C2).
- **Фикс:** не авто-открывать; восстанавливать только при явном действии пользователя.

### B8. send.js debounce подавляет быстрые легитимные сообщения
- `sources/js/send.js:11-12,307-312`: debounce 500 мс стоит ДО логики очереди/busy; двойной Enter
  теряется молча. Поведение спорное — проверить intent (анти-double-click vs потеря сообщений).
- **Фикс:** применять debounce только к дублю идентичного текста; остальное — в очередь.

### B9. Privacy: история сессий и сниппеты файлов в localStorage без шифрования
- `aich.sessions.v1` / `aich.state.v1` содержат переписку и фрагменты кода (возможно секреты);
  `.data/WebView2Data` — профиль WebView2 (cookies/cache) внутри каталога проекта (в git не попадает — ок).
- **Фикс:** кнопка «Очистить данные»; опциональный экспорт с redaction; предупредить в README.

### B10. highlight.js 11.9.0 (2024) — рекомендовать обновление
- `sources/js/highlight.min.js` (header: v11.9.0). Вывод hljs экранируется, прямого XSS нет, но в
  граммотиках отдельных языков исторически встречались ReDoS-патчи; проверить актуальные advisories
  и обновиться до последней 11.x (веб-доступ в момент аудита был недоступен — проверку не выполнен).

### B11. `_restart.ps1` — хардкод путей и широкий kill
- Корень репозитория: убивает ВСЕ node-процессы с "AICH" в командной строке и стартует с хардкод-путями
  `G:/Programs/NodeJS/node.exe`, `D:/AI/AICH`. Dev-утилита; риск задеть чужие процессы и переносимость.
- **Фикс:** фильтровать по точному пути скрипта; использовать `node` из PATH; вынести в scripts/ и не
  коммитить или задокументировать.

---

## Сводная таблица приоритетов

| ID | Severity | Кратко | Файл:строка |
|----|----------|--------|-------------|
| C1 | 🔴 | Нет server-side enforcement агентских действий | ipc.js:570 · agent-tools.js:1195 |
| C2 | 🔴 | register-allowed-path — любой путь + авто-регистрация | ipc.js:325 · fs.js:268 · core-storage.js:199 |
| C3 | 🔴 | run_shell blocklist обход ⇒ RCE (prompt injection) | config.js:44 · agent-tools.js:1021 |
| H1 | 🟠 | Нет CSP + CDN esm.sh без SRI | index.html:19-44 |
| H2 | 🟠 | Plaintext ключи + SSRF/key-exfil через baseUrl | ide-settings-core.js:6 · freellmapi.js:48 · ai-providers.js:191 |
| H3 | 🟠 | logcat: exec произвольного бинарника из adbPath | logcat/backend/index.js:86 |
| H4 | 🟠 | Prompt injection без изоляции данных | agent-context.js:7 · agent.js:262 · agent-run.js:219 |
| M1 | 🟡 | ReDoS grep/search | agent-tools.js:464 · search/backend:15 |
| M2 | 🟡 | replace-in-project: `$&`-инъекции | search/backend:133 |
| M3 | 🟡 | apply_patch: ошибочная локализация | agent-tools.js:159 |
| M4 | 🟡 | Unbounded кэши/снапшоты | agent-tools.js:34,93 |
| M5 | 🟡 | Symlink escape: resolveInsideRoot без realpath | fs.js:186 |
| M6 | 🟡 | Хрупкий innerHTML-рендер (XML Preview) | xml-preview/index.js:48 |
| M7 | 🟡 | devtools enabled; app:// без realpath | window.js:109,55 |
| M8 | 🟡 | Backend-плагины без integrity | plugin-registry.js:32 |
| M9 | 🟡 | npm-scripts shell:true | npm-scripts/backend:86 |
| B1 | 🟢 | truncateByChars > maxChars | ai.js:75 |
| B2 | 🟢 | openFile dedupe ignores root | editor-tabs.js:175 |
| B3 | 🟢 | isRefusalMessage false positives | agent-run-guards.js:17 |
| B4 | 🟢 | duplicate-read confirm stall в auto | agent-run.js:915 |
| B5 | 🟢 | deleteSession → filtered[0] | sessions.js:105 |
| B6 | 🟢 | slice(-200) осиротит turn-группы | core-sessions.js:59 |
| B7 | 🟢 | restore авто-открывает внешние файлы | core-storage.js:199 |
| B8 | 🟢 | debounce теряет сообщения | send.js:307 |
| B9 | 🟢 | История сессий без шифрования | core-sessions.js / core-storage.js |
| B10 | 🟢 | hljs 11.9.0 — обновить | highlight.min.js |
| B11 | 🟢 | _restart.ps1 хардкод/широкий kill | _restart.ps1 |

---

## Рекомендуемый порядок исправлений

1. **C1 + C2 + C3 (доверие)** — server-side policy, path validation (realpath + регистрация только из
   диалога), контроль run_shell. Закрывает класс «XSS ⇒ RCE».
2. **H1** — CSP + vendoring/SRI CodeMirror (устраняет главный вектор доставки XSS).
3. **H2 + H3** — защита ключей и ограничение исполняемых бинарников.
4. **H4** — изоляция недоверенного контента в промптах.
5. **M1–M9** — точечный hardening (ReDoS, `$&`, realpath, caches, plugins).
6. **B-пункты** — надёжность/UX.

Быстрые wins без рефакторинга:
- убрать публичный `register-allowed-path` и авто-регистрацию при restore (C2/B7);
- в `auto` не авто-approve `run_shell` (C3);
- CSP meta + локальный vendoring CodeMirror (H1);
- `realpath` в `resolveInsideRoot` и app://-протоколе (M5/M7);
- `() => replacement` в replace-in-project (M2);
- отключить devtools в релизе (M7).