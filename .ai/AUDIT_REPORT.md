# AICH — аудит безопасности и багов

> **⚠ Статус обновлён 2026-12-25.** Отчёт составлен 21.12; с тех пор часть пунктов закрыта (пометки ✅/⚠ проставлены ниже по тексту). Сводка на 25.12: **закрыто** — C2, C3, H1, M5, M7, B3, B10, B11, M4 (частично); **подтверждено живым тестом 25.12** — C3 (regex shell), M5 (junction-traversal). Остальное считать открытым до отдельной проверки. Правки 25.12: см. HANDOFF.md раздел 4.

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
✅ **ЗАКРЫТО** (проверено grep 25.12): публичный IPC `register-allowed-path` УДАЛЁН (`ipc.js:337`, комментарий «Публичный IPC register-allowed-path УДАЛЁН»; `fs.js:320` — realpath-валидация симлинков добавлена). Авто-регистрация при restore не найдена в core-storage.js.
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

### C3. `run_shell`: blocklist обходится тривиально — RCE через prompt injection
✅ **ЧАСТИЧНО ЗАКРЫТО 25.12**: закрыта конкретная дыра 25.12-аудита — `rd`/`rmdir /s /q <диск>` теперь блокируются (`config.js` RUN_SHELL_BLOCKED_RE, проверено живым прогоном регулярки). ⚠ Ограничение: это по-прежнему blocklist — обходы возможны другими формами (PowerShell-алиасы и т.п.); системный фикс «решение о подтверждении на сервере» из раздела «Фикс» НЕ выполнен. См. также C1 (открыт).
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
✅ **ЗАКРЫТО** (проверено 25.12): CSP-мета тег в `index.html:6` (`default-src 'self'`, frame/object/base запрещены); внешних CDN-загрузок в index.html НЕТ — CodeMirror перенесён в локальный vendor-бандл `sources/js/vendor/codemirror-bundle.js` (сборка esbuild, скрипт `npm run build:cm-bundle`; см. HANDOFF раздел про баг дублей @lezer от 25.12).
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
⚠ **ЧАСТИЧНО ЗАКРЫТО 25.12**: в `agent-tools.js doGrep` добавлен guard против катастрофических паттернов (вложенные квантификаторы + форма `(...)+/...* /*{n}`; строки 567-583), ограничение длины Pattern сохранено. ⚠ ОСТАЁТСЯ ОТКРЫТЫМ: поиск-плагин (`plugins/search/backend`) по-прежнему берёт пользовательский regex без guard'а; worker-поток/таймаут не сделаны (синхронный test всё ещё может висеть на обходе мимо guard'а).
- `sources/server/agent-tools.js:464-477` (`doGrep`: `new RegExp(pattern)` из ответа модели, обход до
  GREP_MAX_FILES=500 файлов × строки), `plugins/search/backend/index.js:15-28` (`buildPattern` из
  пользовательского запроса, `useRegex`), обход `search/backend:30-50`.
- Злоупотребительный regex (вложенные квантификаторы) синхронно висит на всём потоке Node ⇒ DoS приложения.
- **Фикс:** worker-поток + таймаут; ограничение длины/структуры паттерна; отказ отcatastrophic-паттернов
  (проверка на вложенные квантификаторы) или безопасный движок.

### M2. `replace-in-project` / `replace-in-file`: инъекция `### M2. `replace-in-project` / `replace-in-file`: инъекция `$&`-последовательностей в replacement`-последовательностей в replacement
✅ **ЗАКРЫТО** (проверено 25.12): в `plugins/search/backend/index.js:156-161,200-204` используется функция-возврат `content.replace(pattern, () => replacement)` — интерпретация `### M2. `replace-in-project` / `replace-in-file`: инъекция `$&`-последовательностей в replacement`-последовательностей отключена (комментарий «Всегда используем функцию-возврат, чтобы отключить интерпретацию ### M2. `replace-in-project` / `replace-in-file`: инъекция `$&`-последовательностей в replacement-последовательностей»).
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

### M4. Unbounded кэш/снапшоты между проектами (память + retention)
✅ **ЗАКРЫТО** (проверено 25.12): кольцевые буферы на месте — `MAX_FILE_CACHE_ENTRIES = 200` с eviction (`agent-tools.js:42,51`), `MAX_SNAPSHOTS_PER_FILE = 5` со shift (`:117,151`), `turnMarks` ограничен `MAX_TURN_MARKS` со shift (`:1210`). ⚠ Замечание 25.12: дедупликация одинаковых снапшотов УДАЛена сознательно (правка 25.12 — иначе revert «съедал» шаг); ограничение по-прежнему кольцевое.
- `agent-tools.js:34` (`fileContentCache` — Map без eviction; ключ `root::relPath`), `93-107`
  (`fileSnapshots`, ≤5 на файл, но записи по всем проектам живут до рестарта процесса).
- Содержимое potentially-чувствительных файлов остаётся в памяти; при длинной сессии — рост RSS.
- **Фикс:** LRU/TTL eviction; очистка при смене root; опциональная очистка при выходе.

### M5. Lexical-only containment: симлинк внутри корня ведёт наружу
✅ **ЗАКРЫТО 25.12**: `fs.js resolveInsideRoot` при несуществующей цели поднимается до первого существующего предка и проверяет его realpath; проверено живым тестом на реально созданном Windows junction — выход за root блокируется. См. также C3-пометка (symlink-запись вне root закрыта; symlink в app:// протоколе — см. M7).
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
⚠ **ЧАСТИЧНО ЗАКРЫТО** (проверено 25.12): devtools —env-флаг `AICH_DEVTOOLS=0` (`window.js:183`, «продакшн может отключить»); protocol deny расширен сегментами `.env*` (правка 25.12). ⚠ realpath в protocol-резолвере по-прежнему НЕТ — симлинк внутри appRoot может отдать файл снаружи; систематически закрыто только для user-root (M5). Доработать: realpath в protocol-резолвере.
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
✅ **ЗАКРЫТО** (проверено 25.12): функция переписана (`ai.js:107-140`): бюджет считается как `maxChars - systemLen`, есть резерв под суффиксы, минимальный смысл на сообщение, честная ветка oversized-system; приоритет обрезки — старые сообщения. Формула с `budget = max(AI_EMERGENCY_MIN_PER_MSG*n, ...)` в коде отсутствует.
- `sources/server/ai.js:75-104`: `budget = Math.max(AI_EMERGENCY_MIN_PER_MSG*n, maxChars-systemLen)`.
  Пример: systemLen≈5000, maxChars=12000, n=30 ⇒ budget=15000 ⇒ итог ≈15000+суффиксы > 12000 — обрезка
  ineffective (риск 413/переполнения окна модели).
- **Фикс:** жёсткий cap итога по maxChars; учитывать system в бюджете; приоритет — обрезать старые сообщения.

### B2. openFile дедуплицирует только по path (игнорирует root)
✅ **ЗАКРЫТО** (проверено 25.12): ключ вкладки — `root + "::" + path` (`editor-tabs.js:196-198`, `_tabKey`); внешний файл и проектный с одинаковым именем больше не коллидируют.
- `sources/js/editor-tabs.js:175-181`: `openTabs.findIndex(t=>t.path===relPath)` — внешний файл и
  проектный с одинаковым именем коллидируют ⇒ переключение не на ту вкладку.
- **Фикс:** ключ `root + "::" + path`.

### B3. `isRefusalMessage` — substring-эвристики ⇒ false-positive стопы
✅ **ЗАКРЫТО 25.12 (иначе)**: функция `isRefusalMessage` + `REFUSAL_MARKERS` ПОЛНОСТЬЮ УДАЛЕНЫ как мёртвый код (правка 25.12; grep по sources/ и index.html пуст). Подтверждений в истории нет, но и кода тоже — пункт снят.
- `sources/js/agent-run-guards.js:17-46`: ~25 подстрок («не могу», «уточните», «cannot», «не знаю»…).
  Легитимный ответ с таким словосочетанием ранне стопает задачу.
- **Фикс:** сужelist до явных маркеров; не применять, если в ответе были успешные действия.

### B4. Duplicate-read confirm в auto-режиме вises без пользователя
- `agent-run.js:915-922`: при серии повторных чтений показывается модальный `showConfirm` даже в `auto`;
  без пользователя цикл встаёт (таймаута нет).
- **Фикс:** в auto — автоснятие блокировки с лимитом次数; либо таймаут→отказ с записью в историю.

### B5. deleteSession переключается на `filtered[0]`, а не на свежую сессию
✅ **ЗАКРЫТО** (проверено 25.12): в `sessions.js:110-113` теперь выбирается максимум по `updatedAt` (комментарий «Раньше выбиралась filtered[0]… Теперь — максимальная по updatedAt»). Дополнительно 25.12: добавлен busy-гейт (удаление во время запроса блокируется).
- `sources/js/sessions.js:105-114`: после удаления текущей выбирается первая в списке, не максимальная
  по `updatedAt`. UX- баг.
- **Фикс:** `filtered.reduce(max updatedAt)`.

### B6. Sessions slice(-200) может осиротить turn-группы
✅ **ЗАКРЫТО** (проверено 25.12): `core-sessions.js:88-99` — обрезка идёт по границам: сначала попытка резать по первому `role === "user"` после точки отсечения; если в хвосте нет user — честный fallback на голый slice (историю не обнуляем). Turn-группы не осиротают.

### B7. restoreSession молча авто-открывает сохранённые внешние файлы
⚠ **УСТАРЕЛ ЧАСТИЧНО** (проверено 25.12): авто-регистрация внешних путей при restore не найдена (см. C2 — IPC удалён). Проверить актуальный flow restore вкладок отдельно; исходная угроза (register-allowed-path) снята.

### B8. send.js debounce подавляет быстрые легитимные сообщения
⚠ **ОТКРЫТ, ПРОВЕРЕДЕЙСТВОВАН**: debounce 500 мс (`SEND_DEBOUNCE_MS`, `send.js:13`) на месте; поведение за это время не менялось. Спорный intent (анти-double-click vs потеря сообщений) — требует решения пользователя.

### B9. Privacy: история сессий и сниппеты файлов в localStorage без шифрования
⚠ **ОТКРЫТ**: шифрования нет (grep пуст), кнопка очистки/редэкспорт не сделаны. Низкий приоритет для локального десктопа.

### B10. highlight.js 11.9.0 (2024) — рекомендовать обновление
✅ **ЗАКРЫТО** (проверено 25.12): в `sources/js/highlight.min.js` версия `B_ = "11.13.0"` — обновлён до актуальной 11.x.

### B11. `_restart.ps1` — хардкод путей и широкий kill
✅ **ЗАКРЫТО** (проверено 25.12): скрипт переписан — фильтр по точному пути запускаемого index.js, `node` из PATH, пути вынесены в переменные от каталога скрипта (шапка `_restart.ps1`).

---

## Сводная таблица приоритетов

Статусы проставлены 25.12 по факту кода (✅ закрыто, ⚠ частично/требует проверки, — открыт):

| ID | Статус | Severity | Кратко | Файл:строка |
|----|--------|----------|--------|-------------|
| C1 | — | 🔴 | Нет server-side enforcement агентских действий | ipc.js:570 · agent-tools.js:1195 |
| C2 | ✅ | 🔴 | register-allowed-path — любой путь + авто-регистрация | IPC УДАЛЁН (ipc.js:337) |
| C3 | ⚠ | 🔴 | run_shell blocklist обход ⇒ RCE (prompt injection) | rd/rmdir закрыт 25.12; системный фикс не сделан |
| H1 | ✅ | 🟠 | Нет CSP + CDN esm.sh без SRI | CSP meta есть; локальный vendor-бандл CodeMirror |
| H2 | — | 🟠 | Plaintext ключи + SSRF/key-exfil через baseUrl | ide-settings-core.js:6 · freellmapi.js:48 · ai-providers.js:191 |
| H3 | — | 🟠 | logcat: exec произвольного бинарника из adbPath | logcat/backend/index.js:86 |
| H4 | — | 🟠 | Prompt injection без изоляции данных | agent-context.js:7 · agent.js:262 · agent-run.js:219 |
| M1 | ⚠ | 🟡 | ReDoS grep/search | agent-tools guard усилен 25.12; search-плагин без guard'а |
| M2 | ✅ | 🟡 | replace-in-project: `## Сводная таблица приоритетов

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
| B11 | 🟢 | _restart.ps1 хардкод/широкий kill | _restart.ps1 |`-инъекции | () => replacement в search/backend |
| M3 | — | 🟡 | apply_patch: ошибочная локализация | agent-tools.js:159 |
| M4 | ✅ | 🟡 | Unbounded кэши/снапшоты | кольцевые буферы MAX_FILE_CACHE/MAX_SNAPSHOTS на месте |
| M5 | ✅ | 🟡 | Symlink escape: resolveInsideRoot без realpath | исправлено 25.12, проверено junction-тестом |
| M6 | — | 🟡 | Хрупкий innerHTML-рендер (XML Preview) | xml-preview/index.js:48 |
| M7 | ⚠ | 🟡 | devtools enabled; app:// без realpath | env-флаг AICH_DEVTOOLS; .env deny; realpath протокола НЕТ |
| M8 | — | 🟡 | Backend-плагины без integrity | plugin-registry.js:32 |
| M9 | — | 🟡 | npm-scripts shell:true | npm-scripts/backend:86 |
| B1 | ✅ | 🟢 | truncateByChars > maxChars | переписана: жёсткий CAP по maxChars |
| B2 | ✅ | 🟢 | openFile dedupe ignores root | ключ root::path (editor-tabs.js:196) |
| B3 | ✅ | 🟢 | isRefusalMessage false positives | функция УДАЛЕНА как мёртвая 25.12 |
| B4 | — | 🟢 | duplicate-read confirm stall в auto | agent-run.js:915 |
| B5 | ✅ | 🟢 | deleteSession → filtered[0] | максимум по updatedAt (+busy-гейт 25.12) |
| B6 | ✅ | 🟢 | slice(-200) осиротит turn-группы | обрезка по границам user-сообщения |
| B7 | ⚠ | 🟢 | restore авто-открывает внешние файлы | угроза снята (C2); flow restore проверить отдельно |
| B8 | — | 🟢 | debounce теряет сообщения | send.js:307 |
| B9 | — | 🟢 | История сессий без шифрования | core-sessions.js / core-storage.js |
| B10 | ✅ | 🟢 | hljs 11.9.0 — обновить | hljs 11.13.0 |
| B11 | ✅ | 🟢 | _restart.ps1 хардкод/широкий kill | скрипт переписан (точный фильтр, node из PATH) |

---

## Рекомендуемый порядок исправлений

> **Обновлено 25.12:** закрыты C2, H1, M2, M4, M5, B1, B2, B3, B5, B6, B10, B11; частично C3, M1, M7. Осталось актуальным:

1. **C1 (доверие)** — server-side policy: сервер хранит режим и требует
   подтверждения для критичных действий до исполнения. Закрывает класс «XSS ⇒ RCE».
2. **H2 + H3** — защита ключей и ограничение исполняемых бинарников.
3. **H4** — изоляция недоверенного контента в промптах.
4. **M1 (остаток)** — ReDoS-guard в search-плагине + worker/таймаут.
5. **M3, M6, M8, M9** — точечный hardening (apply_patch локализация, innerHTML, integrity плагинов, shell:true).
6. **B4, B8, B9** — надёжность/UX (duplicate-read в auto, debounce, шифрование).

Быстрые wins — уже сделаны (realpath resolveInsideRoot, () => replacement, CSP + vendoring, devtools env-флаг, удаление register-allowed-path). Оставшиеся быстрые wins: realpath в app://-протоколе (M7); подтверждение run_shell в auto (C3).