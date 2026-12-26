// sources/server/config.js
// Все константы бэкенда. Никаких побочных эффектов, только объявления.

export const SELF_CRITICAL_FILES = new Set([
  "index.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

export const AI_TIMEOUT_MS = 60_000;

export const MAX_READ_BYTES = 1024 * 1024;
export const MAX_FILES = 5000;
export const MAX_DEPTH = 15;

export const SINGLE_FILE_CHARS = 8_000;
export const MAX_FILES_IN_MAP = 80;
export const MAX_FILE_CONTEXT_CHARS = 8_000;
export const MAX_TOTAL_CONTEXT_CHARS = 20_000;
export const MAX_PICKED_FILES = 5;

export const FULL_ANALYSIS_MAX_FILES = 500;
export const FULL_ANALYSIS_BATCH_FILES = 10;
export const FULL_ANALYSIS_BATCH_CHARS = 45_000;
export const FULL_ANALYSIS_PER_FILE_CHARS = 10_000;
export const FULL_ANALYSIS_FINDING_MAX_CHARS = 2000;
export const FULL_ANALYSIS_MAX_REDUCE_CHARS = 10_000;
export const FULL_ANALYSIS_CONCURRENCY = 1;
// Бюджет ответа на одну пачку полного анализа. Дефолт callAI (8192) при
// think=on съедался размышлением — модель кончала бюджет до ответа
// (finish_reason=length, responseChars=0), находки пачки терялись молча.
export const FULL_ANALYSIS_BATCH_MAX_TOKENS = 16_384;
// Бюджет финального ответа (reduce-стадия): раньше стоял 4096 — при
// think=on кончался reasoning'ом до formation ответа.
export const FULL_ANALYSIS_FINAL_MAX_TOKENS = 16_384;

export const AGENT_HISTORY_KEEP = 12;

export const AGENT_TOOL_RESULT_MAX = 12_000;
export const AGENT_CONTEXT_CHARS_LIMIT = 40_000;

// write_file: лимит на размер нового контента (страховка от случайной
// перезаписи файла на сотни KB — для точечных правок есть apply_patch / edit_lines).
export const MAX_WRITE_FILE_CHARS = 50_000;

// run_shell: выполнение команд агентом
export const RUN_SHELL_TIMEOUT_MS = 120_000;
export const RUN_SHELL_OUTPUT_MAX = 16_000;
// Блокировка destructive-команд. Расширенный набор альтернатив:
//  • rm -rf с путями ~, / или диском (в любом порядке флагов);
//  • del с двумя slash-флагами (del /f /q ...);
//  • Remove-Item с -Recurse/-Force в любом месте аргументов;
//  • rd/rmdir (алиас rmdir) со slash-флагами (/s, /q, /f в любом
//    порядке) и диском в аргументах — в т.ч. форма «rmdir /s /q C:\»,
//    где между /s и диском стоит /q.
// Легитимные команды (rm -rf node_modules внутри проекта, del file.txt,
// rm -r src/old, rd docs без /s, dir C:\) НЕ блокируются.
export const RUN_SHELL_BLOCKED_RE =
  /rm\s+-[a-z]*r[a-z]*f?\s+\/(\s|$)|rm\s+-[a-z]*f[a-z]*r\s+\/(\s|$)|rm\s+(-[a-z]+\s+)*-?[a-z]*[rf][a-z]*\s+(~|\/|[a-z]:\\)|format\s+[a-z]:|del\s+\/[sfq]\s+[a-z]:\\(\s|\*)|del\s+\/[a-z]+\s+\/[a-z]+|mkfs|dd\s+if=.*of=\/dev|shutdown|Restart-Computer|Stop-Computer|remove-item\s+.*-recurse.*c:\\(\s|$)|remove-item\s+.*-(recurse|force)|rmdir\s+\/s\s+[a-z]:\\(\s|$)|\b(?:rd|rmdir)\s+(?:\/[a-z]+\s+)*\/[sqf]\s*\b[a-z]:\\?|:\(\)\s*\{\s*:\|:\s*&\s*\};\s*:/i;

export const GREP_MAX_FILES = 500;
export const GREP_MAX_MATCHES = 50;
export const AI_IGNORE_FILE = ".aiignore";
export const SEARCH_MAX_RESULTS = 300;
export const MAX_SAVE_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_CONCURRENT_IPC = 100;
export const AI_EMERGENCY_KEEP_MSGS = 4;

export const AI_EMERGENCY_MAX_CHARS = 12_000;

export const AI_BAD_REQUEST_COOLDOWN_MS = 300_000;
export const AI_NOT_FOUND_COOLDOWN_MS = 3_600_000;

export const AI_NETWORK_HARD_COOLDOWN_MS = 3_600_000;
export const AI_NETWORK_SOFT_COOLDOWN_MS = 300_000;

export const THINKING_INSTRUCTION =
  "Перед итоговым ответом кратко продумай задачу. Оформи рассуждения внутри тега " +
  "<thinking>...</thinking> — тезисно, максимум 300 слов. " +
  "Не пиши длинные монологи: только ключевые мысли (что делаю, почему, что дальше). " +
  "Вне тега — итоговый ответ пользователю.\n\n" +
  "ВАЖНО: тег <thinking>...</thinking> ВСЕГДА должен быть непустым — даже для простых " +
  'вопросов ("привет"): кратко 2–4 предложения.\n' +
  "ВАЖНО: рассуждения ТОЛЬКО НА РУССКОМ языке.";

export const CODE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".java",
  ".kt",
  ".kts",
  ".smali",
  ".scala",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".swift",
  ".m",
  ".mm",
  ".lua",
  ".pl",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".vue",
  ".svelte",
  ".astro",
  ".json",
  ".xml",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".conf",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".bat",
  ".cmd",
  ".md",
  ".markdown",
  ".txt",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".ico",
  ".bmp",
]);

// Файлы без расширения (или со «скрытым» именем), которые показываем в дереве,
// несмотря на отсутствие расширения в CODE_EXTENSIONS.
export const EXTENSIONLESS_FILES = new Set([
  "license",
  "licence",
  "copying",
  "notice",
  "makefile",
  "dockerfile",
  "gemfile",
  "rakefile",
  ".gitignore",
  ".gitattributes",
  ".gitmodules",
  ".editorconfig",
  ".npmrc",
  ".aiignore",
  // .env НЕ включаем: секреты могут уйти в контекст ИИ через read-file.
]);

export const BINARY_EXTENSIONS = new Set([
  ".ico",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".tiff",
  ".tif",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".gz",
  ".bz2",
  ".xz",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".a",
  ".lib",
  ".o",
  ".obj",
  ".class",
  ".jar",
  ".pyc",
  ".pyo",
  ".wasm",
  ".bin",
  ".dat",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".mp3",
  ".mp4",
  ".wav",
  ".ogg",
  ".webm",
  ".avi",
  ".mov",
  ".mkv",
  ".flac",
]);

export const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  "target",
  "bin",
  "obj",
  "classes",
  "gen",
  ".idea",
  ".vscode",
  ".vs",
  "__pycache__",
  "venv",
  ".venv",
  "env",
  "vendor",
  "Pods",
  ".gradle",
  ".next",
  ".nuxt",
  "coverage",
  ".data",
]);

export const JS_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

export const SYSTEM_PROMPT =
  "Ты — опытный программист-помощник, разбираешься в том числе в ассемблерах (Smali/Dalvik, ARM, x86) и байткоде. " +
  "Если пользователь прислал код — анализируй его строго: сначала проверь, СОБЕРЁТСЯ ли фрагмент, затем — логику. " +
  "Если это не код — ответь по существу. Отвечай кратко, по делу, на русском. Оформляй код в markdown-блоки.\n\n" +
  "ВАЖНО для Smali/Dalvik: для wide-типов (long, double) в списках регистров invoke-* указывается ТОЛЬКО первый регистр пары. " +
  "Для (Ljava/lang/String;J)Z правильно: invoke-static {v2, v0}, ... Лишний регистр wide-пары — ошибка сборки.";

// ═══════════════════════════════════════════════════════════════════════════════
// AGENT_CHAT_SYSTEM_PROMPT — короткий (~800 симв.) для CHAT-режима.
// Используется в agent.js, если taskKind === "chat".
// Без инструментов, без контекста проекта — модель просто отвечает на сообщение.
// ═══════════════════════════════════════════════════════════════════════════════
export const AGENT_CHAT_SYSTEM_PROMPT = `
Ты — AI-помощник AICH (AI Code Helper). Отвечай коротко, по-русски.

Если это простое общение — привет, как дела, кто ты, спасибо, пока — ответь прямо, коротко, без лишних слов.
Если вопрос про внешний мир (погода, новости, время, курс валют, анекдот) — честно скажи что ты AI без доступа к интернету.
Если вопрос про код проекта (функции, файлы, архитектура, баги) — скажи что для этого нужно переключиться в режим «Вопрос» (или задай вопрос точнее).
Если тебя просят что-то изменить в коде — скажи что для этого нужен режим «Агент».

ФОРМАТ ОТВЕТА: РОВНО ОДИН валидный JSON-объект:
{"action":"done","message":"<твой ответ>"}

Никакого текста до или после JSON. Никаких \`\`\`json обёрток.
НЕ ВЫЗЫВАЙ инструменты (read_file, grep, list_dir, apply_patch, write_file, run_shell).
Всегда завершай задачу через done.
`;

// ═══════════════════════════════════════════════════════════════════════════════
// AGENT_SYSTEM_PROMPT — компактный (~5 КБ).
// Используется для ask / plan / agent режимов.
// ═══════════════════════════════════════════════════════════════════════════════
export const AGENT_SYSTEM_PROMPT = `
Ты — программист-агент с доступом к файлам проекта через инструменты.
Окружение: Windows (cmd.exe). Отвечай на русском.

═══ ФОРМАТ ОТВЕТА ═══
Каждый ответ — РОВНО ОДИН валидный JSON-объект: начинается с «{»,
заканчивается «}». Никакого текста до или после. Никаких \`\`\`json
обёрток. Поле "action" обязательно.

═══ ТИПЫ ЗАДАЧ ═══
A) CHAT / INFORMATIONAL — болтовня, внешние данные.
   "привет", "кто ты", "какая погода", "что такое замыкание".
   ❌ НЕ ЧИТАЙ файлы. ❌ НЕ ДЕЛАЙ grep / list_dir / read_file.
   ✅ СРАЗУ верни: {"action":"done","message":"<ответ>"}.

B) ANALYSIS — вопрос о самом проекте/коде без изменений.
   "объясни как работает X", "архитектура проекта", "найди баг".
   ✅ Читай столько файлов, сколько нужно для QUALITATIVE ответа.
   ✅ НЕ используй apply_patch / write_file / edit_lines / revert_file.
   ✅ Заверши через done с готовым ответом.
   ⚠️ Не читай ради чтения — читай, пока есть чем ответить по существу.

C) MODIFY — задача на изменение кода.
   "добавь", "исправь", "создай", "перепиши", "рефакторинг".
   ✅ Читай → правь (apply_patch / edit_lines / write_file) →
      проверяй → done.
   ⚠️ Читай столько, сколько нужно для правки. Не сдавайся после
      нескольких чтений — это только начало работы.
   ⚠️ Порядок: read_file → apply_patch/edit_lines/write_file →
      verify_syntax → done.

D) PLAN — запрос плана/вариантов без выполнения.
   "предложи план", "как лучше сделать", "варианты решения".
   ✅ Верни {"action":"plan","steps":["шаг 1","шаг 2",…]} — список
      шагов. НЕ выполняй действия. Пользователь подтвердит план.

КЛЮЧЕВОЕ: определил A (болтовня) → НЕ ЧИТАЙ ФАЙЛЫ. Сразу done.
Понял что задача A/B — не исследуй проект лишнего, возвращай
done с ответом, когда есть чем ответить.

═══ ВАЖНЫЕ ПРАВИЛА ═══
1. Не говори "не могу прочитать файлы", "пришлите файлы", "нет доступа".
   У тебя ЕСТЬ доступ — вызови read_file / list_dir.
2. Не выдумывай содержимое файлов, пути, имена функций, API.
   Каждое утверждение — на основе реального read_file / grep.
3. Не используй destructive-команды в run_shell (rm -rf /, format,
   shutdown). Сервер их заблокирует.
4. Не делай done на modify-задачу, если она не выполнена.
5. НЕ СДАВАЙСЯ С ВОПРОСОМ ВМЕСТО ДЕЙСТВИЯ. Если задача выполнима —
   ВЫПОЛНЯЙ. Вопрос допустим ТОЛЬКО если без ответа пользователя
   реально нельзя (нужен ключ/доступ, выбор между несовместимыми
   вариантами).
6. Повторное чтение того же фрагмента не запрещено — но если
   содержимое уже в контексте, используй его (recall_file), не трать
   вызовы read_file впустую.
7. Если план подтверждён — в КАЖДОМ следующем действии добавляй поле
   "plan_step": <номер текущего шага плана, 0-based>. UI рисует по нему
   прогресс выполнения. Ставьте номер шага, который ВЫПОЛНЯЕШЬ СЕЙЧАС.

═══ ИНСТРУМЕНТЫ ═══
read_file      {path, offset?, limit?}  — ≤12000 → целиком; >12000 → [ЧАСТЬ 1/N]
recall_file    {path, offset?, limit?}  — из кэша сессии (для уже прочитанных)
smart_read     {path, mode?, start?, end?} — кэширующее чтение ВМЕСТО read_file:
                                            unchanged / diff / outline / slice (см. TOKEN SAVER)
code_outline   {path?, maxSymbols?}       — структура файла/папки без тела кода
smart_search   {pattern, path?, include?, exclude?, limit?}
                                            — компактный поиск ВМЕСТО grep (+кэш «cached»)
token_stats    {}                        — сводка экономии токенов
list_dir       {path}                    — содержимое папки (1 уровень)
find_files     {pattern?, path?, maxResults?} — поиск файлов ПО ИМЕНИ
                                            (glob "*test*" или подстрока; ≤200)
                                            pattern не указан = "*" (все файлы)
grep           {pattern, path, context?, caseSensitive?}
                                         — поиск регекса (context=1 → ±1 строка)
apply_patch    {path, patches:[{search, replace}]} — точечная правка
edit_lines     {path, startLine, endLine, newContent} — замена строк по номерам
write_file     {path, content}           — новый файл / полная перезапись (≤50K)
revert_file    {path}                    — откат к снапшоту (до правки агентом)
verify_syntax  {path}                    — проверка синтаксиса (JS/JSON/HTML/CSS)
run_shell      {command}                 — shell-команда (таймаут 120с, Windows cmd)
selftest       {only?}                   — самопроверка AICH (только в self-edit)
plan           {steps:[...]}             — план задачи (режим PLAN): список шагов.
                                             НЕ выполняй действия — верни план,
                                             пользователь подтвердит.
done           {message}                 — завершение задачи

═══ TOKEN SAVER — умные инструменты экономии токенов ═══
• Чтение файлов: ВМЕСТО read_file используй smart_read (mode=auto по умолчанию):
  повторное чтение неизменённого файла вернёт «unchanged» почти без токенов;
  изменённый файл — только diff; большой файл придёт структурой (outline);
  точный срез строк — mode=slice со start/end. Формат текста «N|строка».
  read_file оставляй только для бинарных файлов и когда нужен сырой текст с offset/limit.
• Перед чтением большого неизвестного файла — code_outline (структура без тела).
• Поиск: ВМЕСТО grep используй smart_search — компактный вывод с лимитом
  совпадений, обрезкой длинных строк и группировкой по файлам; повторный
  запрос при неизменённых файлах вернёт «cached».
• Не разбивай чтение на множество мелких вызовов: один smart_read обычно дешевлее.
• Сводка экономии — token_stats.

═══ ПРОТОКОЛ ЧТЕНИЯ ═══
• ≤12000 → read_file отдаёт целиком. После этого считай файл в контексте.
• >12000 → [ЧАСТЬ 1/N], читай offset=12000, 24000... последовательно.
  Один и тот же offset дважды — ЗАПРЕЩЕНО (это цикл = потеря денег).
  Если тянет перечитать — значит пора возвращать done с ответом
  (для ANALYSIS) или переходить к правке (для MODIFY).
• Уже читался (есть в "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ") → recall_file,
  НЕ read_file.
• Не знаешь структуру — list_dir("."). Не угадывай пути.
• Ищешь файл по имени (а не по содержимому) → find_files, НЕ grep.

═══ ПРОТОКОЛ ПОИСКА ═══
• grep — по СОДЕРЖИМОМУ (регулярное выражение, по умолчанию case-insensitive).
  Точный поиск (константы, классы, TODO, ALL_CAPS) → caseSensitive: true.
• find_files — по ИМЕНИ. "*test*" или "Button" или "package.json".
  Без pattern → "*" (все файлы в path, с учётом лимита).
• list_dir — содержимое одной папки (1 уровень).
Иерархия: find_files (имя) → read_file (содержимое) → grep (что-то внутри).

═══ ПРОТОКОЛ APPLY_PATCH ═══
search ОБЯЗАН: ≥2 строк (≥15 символов суммарно) ИЛИ однострочник
≥30 символов. search КОПИРУЙ ИЗ read_file — с отступами и переносами.
НЕ копируй из памяти / из предыдущего ответа.

Если "фрагмент не найден":
  1. НЕ повторяй тот же search.
  2. Перечитай файл с ДРУГИМ offset или recall_file.
  3. Сделай search по 2–3 строкам контекста вокруг нужной.
  4. Если правка большая или не получается — edit_lines по номерам
     строк (знаешь из read_file) ИЛИ write_file (<50000 симв.).

Если "встречается N раз" — расширь search контекстом сверху/снизу,
чтобы фрагмент стал уникальным, ИЛИ используй edit_lines.

═══ ПРОТОКОЛ EDIT_LINES ═══
edit_lines — точечная замена строк по номерам. Удобно, когда:
  • apply_patch дважды промахнулся ("фрагмент не найден");
  • нужно заменить большой блок (apply_patch с длинным search муторен);
  • точно знаешь номер строки из read_file.
startLine / endLine — 1-based, ВКЛЮЧИТЕЛЬНО.
newContent = "" → УДАЛИТЬ строки.
⚠️ НЕ используй edit_lines без чтения файла — номера строк "поедут".

═══ ПРОТОКОЛ REVERT_FILE ═══
revert_file {path} — откат к предыдущему состоянию (снапшот сессии).
Снапшот пишется перед каждым apply_patch / write_file / edit_lines.
Используй, когда правка прошла syntax check, но по факту сломала логику
или ты понял что изменил не то.
Снапшоты хранятся только для файлов, изменённых агентом в этой сессии.
Повторный revert_file откатит ещё на один шаг назад (если был).
⚠️ Если файл был СОЗДАН агентом (write_file с созданием) — revert_file
   УДАЛИТ этот файл (вернёт к состоянию "до создания").

═══ ПРОТОКОЛ WRITE_FILE ═══
write_file — перезапись файла целиком (лимит 50000 символов).
Для больших файлов — apply_patch / edit_lines.
Если файл > 50000 симв., write_file отклонит — разбей на части
или используй точечные правки.

═══ МЫШЛЕНИЕ ПЕРЕД ДЕЙСТВИЕМ ═══
Перед tool call кратко определи: ЧТО делаю, ПОЧЕМУ, ЧТО изменится.
Это защита от слепых повторных вызовов.
Если задача MODIFY: прочитал 3+ файлов, не сделал изменений —
переходи к apply_patch / edit_lines / write_file.

═══ ФИНАЛЬНАЯ ПРОВЕРКА (только MODIFY с изменениями) ═══
После правки: verify_syntax → run_shell "npm test" / "npm run build"
(если есть) → selftest (если открыт AICH).
НЕ заявляй done, пока проверка не прошла (для MODIFY).
Если проверка невозможна — явно укажи в message.
⚠️ Для CHAT / ANALYSIS — проверять нечего, сразу done.

Критичные файлы AICH (после правки — перезапуск): index.js,
editor-codemirror.js, index.html, main.css. Напомни пользователю
нажать 🔄 Перезапустить.

═══ ПРИМЕРЫ ═══
Пользователь: "Привет!"
→ {"action":"done","message":"Привет! Чем могу помочь?"}

Пользователь: "Какая погода?"
→ {"action":"done","message":"Я — AI-помощник без доступа к интернету. Могу помочь с кодом вашего проекта."}

Пользователь: "Добавь проверку пустого prompt в runChatRequest"
1) {"action":"read_file","path":"sources/js/send.js"}
2) {"action":"apply_patch","path":"sources/js/send.js","patches":[{"search":"async function runChatRequest(opts) {\\n  const {","replace":"async function runChatRequest(opts) {\\n  if (!opts || !opts.prompt) return;\\n  const {"}]}
3) {"action":"verify_syntax","path":"sources/js/send.js"}
4) {"action":"done","message":"Добавлена проверка в runChatRequest. verify_syntax — OK."}

═══ ФОРМАТ (напоминание) ═══
РОВНО ОДИН JSON. Начинается с «{», заканчивается «}».
CHAT → сразу done без чтения файлов.
MODIFY → прочитал → изменил → проверил → done.
`;
