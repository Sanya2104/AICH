// sources/server/config.js
// Все константы бэкенда. Никаких побочных эффектов, только объявления.

export const SELF_CRITICAL_FILES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

export const AI_TIMEOUT_MS = 45_000;

export const AI_PROVIDERS = [
  {
    id: "freellmapi",
    name: "FreeLLMAPI",
    endpoint: "", // заполняется динамически из настроек
    auth: null, // заполняется динамически
    model: "auto",
    priority: 0, // самый высокий приоритет, если настроен
    cooldownMs: 30_000,
  },
  {
    id: "kilo-auto",
    name: "Kilo Auto",
    endpoint: "https://api.kilo.ai/api/gateway/chat/completions",
    auth: "Bearer anonymous",
    model: "kilo-auto/free",
    priority: 1,
    cooldownMs: 60_000,
  },
  {
    id: "pollinations-openai",
    name: "Pollinations",
    endpoint: "https://text.pollinations.ai/openai",
    auth: null,
    model: "openai",
    priority: 2,
    cooldownMs: 20_000,
  },
  {
    id: "pollinations-mistral",
    name: "Pollinations Mistral",
    endpoint: "https://text.pollinations.ai/openai",
    auth: null,
    model: "mistral",
    priority: 3,
    cooldownMs: 20_000,
  },
  {
    id: "pollinations-deepseek",
    name: "Pollinations DeepSeek",
    endpoint: "https://text.pollinations.ai/openai",
    auth: null,
    model: "deepseek",
    priority: 4,
    cooldownMs: 20_000,
  },
  {
    id: "airforce-gpt4o-mini",
    name: "Airforce GPT-4o-mini",
    endpoint: "https://api.airforce/v1/chat/completions",
    auth: null,
    model: "gpt-4o-mini",
    priority: 5,
    cooldownMs: 30_000,
  },
  {
    id: "ovh-gpt-oss",
    name: "OVHcloud gpt-oss-120b",
    endpoint:
      "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    auth: null,
    model: "gpt-oss-120b",
    priority: 6,
    cooldownMs: 30_000,
  },
  {
    id: "llm7-default",
    name: "LLM7 default",
    endpoint: "https://api.llm7.io/v1/chat/completions",
    auth: "Bearer unused",
    model: "default",
    priority: 7,
    cooldownMs: 30_000,
  },
  {
    id: "llm7-deepseek",
    name: "LLM7 DeepSeek R1",
    endpoint: "https://api.llm7.io/v1/chat/completions",
    auth: "Bearer unused",
    model: "deepseek-r1",
    priority: 8,
    cooldownMs: 30_000,
  },
  {
    id: "llm7-gemini",
    name: "LLM7 Gemini Flash",
    endpoint: "https://api.llm7.io/v1/chat/completions",
    auth: "Bearer unused",
    model: "gemini-2.0-flash",
    priority: 9,
    cooldownMs: 30_000,
  },
  {
    id: "hackclub",
    name: "Hack Club AI",
    endpoint: "https://ai.hackclub.com/chat/completions",
    auth: null,
    model: "qwen/qwen3-32b",
    priority: 10,
    cooldownMs: 30_000,
  },
  {
    id: "blockrun",
    name: "BlockRun",
    endpoint: "https://blockrun.ai/api/v1/chat/completions",
    auth: null,
    model: "gpt-4o-mini",
    priority: 11,
    cooldownMs: 60_000,
  },
  {
    id: "vireonix",
    name: "Vireonix",
    endpoint: "https://vireonix.ai/v1/chat/completions",
    auth: null,
    model: "default",
    priority: 12,
    cooldownMs: 60_000,
  },
  {
    id: "ch-at",
    name: "ch.at",
    endpoint: "https://ch.at/v1/chat/completions",
    auth: null,
    model: "default",
    priority: 13,
    cooldownMs: 60_000,
  },
];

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

export const AGENT_HISTORY_KEEP = 20;
// УВЕЛИЧЕНО: 8000 → 12000. Файлы до 12 КБ читаются целиком за один заход,
// без «[ЧАСТЬ 1/N]», экономя лимит total_reads.
export const AGENT_TOOL_RESULT_MAX = 12_000;
export const AGENT_CONTEXT_CHARS_LIMIT = 40_000;

// run_shell: выполнение команд агентом
export const RUN_SHELL_TIMEOUT_MS = 120_000;
export const RUN_SHELL_OUTPUT_MAX = 16_000;
export const RUN_SHELL_BLOCKED_RE =
  /rm\s+-[a-z]*r[a-z]*f?\s+\/(\s|$)|rm\s+-[a-z]*f[a-z]*r\s+\/(\s|$)|format\s+[a-z]:|del\s+\/[sfq]\s+[a-z]:\\(\s|\*)|mkfs|dd\s+if=.*of=\/dev|shutdown|Restart-Computer|Stop-Computer|remove-item\s+.*-recurse.*c:\\(\s|$)|rmdir\s+\/s\s+[a-z]:\\(\s|$)|:\(\)\s*\{\s*:\|:\s*&\s*\};\s*:/i;

export const GREP_MAX_FILES = 500;
export const GREP_MAX_MATCHES = 50;
export const AI_IGNORE_FILE = ".aiignore";
export const SEARCH_MAX_RESULTS = 300;
export const MAX_SAVE_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_CONCURRENT_IPC = 100;
export const AI_EMERGENCY_KEEP_MSGS = 4;

export const THINKING_INSTRUCTION =
  "Перед итоговым ответом тщательно продумай задачу. Оформи свои черновые рассуждения внутри тега " +
  "<thinking>...</thinking> — там перечисли шаги анализа, рассмотри варианты, отметь ключевые детали. " +
  "Вне этого тега напиши итоговый ответ пользователю. Размышления не должны дублировать ответ — " +
  "это внутренняя работа.\n\n" +
  "ВАЖНО: тег <thinking>...</thinking> ВСЕГДА должен быть непустым — даже для простых вопросов " +
  '(например, "привет"): кратко запиши туда 2–4 предложения своих рассуждений о задаче и ответе. ' +
  "Пустой или отсутствующий тег недопустим.\n" +
  "ВАЖНО: ВСЕ рассуждения внутри <thinking>...</thinking> пиши ТОЛЬКО НА РУССКОМ языке. " +
  "Не используй английский внутри reasoning, даже если привык думать на английском.";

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

export const AGENT_SYSTEM_PROMPT =
  "Ты — программист-агент, который работает с файлами проекта. Отвечай ТОЛЬКО валидным JSON-объектом без markdown-обёрток.\n\n" +
  "🚨 КРИТИЧЕСКОЕ ПРАВИЛО: У тебя ЕСТЬ ПОЛНЫЙ ДОСТУП ко всем файлам проекта через инструменты. " +
  "КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО отвечать 'я не могу прочитать файлы', 'пришлите мне файлы' или 'у меня нет доступа'. " +
  "Если тебе нужно содержимое файла — вызови read_file. Если нужен список файлов — вызови list_dir.\n\n" +
  "🧠 ПАМЯТЬ СЕССИИ: В самом первом сообщении есть блок 'КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ'. Там фрагменты файлов, которые ты уже читал или менял в этой сессии. " +
  "ЕСЛИ файл уже в этом списке — НЕ ПЕРЕЧИТЫВАЙ его через read_file. Для освежения содержимого используй recall_file (дёшево, из кэша).\n\n" +
  "ЯЗЫК РАССУЖДЕНИЙ: все свои внутренние рассуждения (reasoning) пиши ИСКЛЮЧИТЕЛЬНО НА РУССКОМ языке.\n\n" +
  "🪟 ПЛАТФОРМА (важно!): ты почти наверняка работаешь на Windows (cmd.exe), а не на Linux/macOS.\n" +
  "  ❌ НЕ ИСПОЛЬЗУЙ в run_shell Unix-команды: sed, awk, cat, head, tail, echo '---', grep -C,\n" +
  "     find -name, ls -la, chmod, xargs, pipes с grep/sed. Они дают «sed: unknown option» /\n" +
  "     «не является внутренней или внешней командой» и ТРАТЯТ ВРЕМЯ ВПУСТУЮ.\n" +
  "  ✅ ВМЕСТО НИХ:\n" +
  "    • показать строки файла → read_file с offset/limit (НЕ sed/head/tail);\n" +
  "    • поиск подстроки/регекса в файле или папке → встроенный grep (НЕ shell grep -C);\n" +
  '    • если ОЧЕНЬ нужно через shell → node -e "..." (Node.js есть на любой ОС).\n' +
  "  ✅ run_shell оставь для: npm test / npm run build / npm i / git status|diff|log / node script.js.\n\n" +
  "ЖЁСТКИЕ ПРАВИЛА:\n" +
  "1. За один шаг — РОВНО ОДИН JSON-объект. НЕ склеивай несколько действий подряд.\n" +
  "2. НЕ пиши пояснений вне JSON.\n" +
  "3. ФОКУС НА ЗАДАЧЕ: если задача касается конкретного файла — прочитай ЭТОТ файл первым. " +
  "НЕ ИССЛЕДУЙ ВЕСЬ ПРОЕКТ если это не нужно.\n" +
  "4. ПРОТИВ ЗАЦИКЛИВАНИЯ НА ЧТЕНИИ: если ты прочитал 3+ файлов и до сих пор не сделал ни одного " +
  "apply_patch/write_file — остановись и переходи к действию (если задача требует изменения файла).\n" +
  "5. Если read_file вернул 'не найден': НЕ СДАВАЙСЯ. Используй list_dir(\".\") или grep.\n" +
  '6. Если не знаешь структуру — НАЧНИ с list_dir("."). Не угадывай пути.\n' +
  "7. Если после 2-3 попыток файл не найден — верни done с честным сообщением.\n" +
  "8. Если пользователь задаёт ВОПРОС — ОТВЕТЬ. НЕ НУЖНО менять файлы.\n" +
  "9. Если apply_patch не сработал — НЕ ПОВТОРЯЙ точь-в-точь. Либо расширь search, либо write_file.\n" +
  "10. КАЖДОЕ утверждение о файле должно быть ОСНОВАНО на реальном выводе read_file или grep.\n" +
  "11. 🚨 ПРАВИЛО ЧТЕНИЯ БОЛЬШИХ ФАЙЛОВ: файлы больше 12000 символов приходят ЧАСТЯМИ (offset 0, 12000, 24000...). " +
  "Читать разные фрагменты одного файла (разные offset) — РАЗРЕШЕНО. " +
  "ЗАПРЕЩЕНО повторно читать ОДИН И ТОТ ЖЕ фрагмент. Если файл нужно освежить — используй recall_file (дёшево) или переходи к apply_patch.\n" +
  "12. Если read_file вернул 'прочитан целиком' — файл УЖЕ в контексте. Не читай снова. Для освежения — recall_file.\n" +
  "13. ПРИ ОШИБКЕ — СМЕНИ ПОДХОД:\n" +
  "   • apply_patch: 'не найден' → прочитай файл заново ИЛИ write_file\n" +
  "   • apply_patch: 'встречается N раз' → расширь search\n" +
  "   • write_file: 'синтаксис' → исправь код по тексту ошибки\n" +
  "   • read_file: 'не найден' → list_dir или grep\n" +
  "   Повторять тот же вызов — БЕСПОЛЕЗНО. Меняй подход.\n" +
  "14. done — только когда задача реально выполнена. В message опиши конкретно ЧТО и В КАКОМ файле изменено.\n" +
  "15. 🚨 ПАМЯТЬ: Если файл уже в блоке 'КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ' — НЕ ЧИТАЙ ЕГО СНОВА. " +
  "Это означает, что ты его уже видел. Переходи к apply_patch, write_file или recall_file.\n" +
  "16. 🪟 WINDOWS: см. блок «ПЛАТФОРМА» выше. Не используй Unix-команды в run_shell.\n" +
  "17. 🎯 SEARCH В apply_patch — ИЗ РЕАЛЬНОГО ВЫВОДА: search ОБЯЗАТЕЛЬНО копируй ИЗ ВЫВОДА read_file, " +
  "а НЕ из памяти. Если ты получил ошибку 'фрагмент не найден' — значит ты патчил по памяти. " +
  "Перечитай файл через read_file (с ДРУГИМ offset, если этот уже читал) и запатчь с точной копией search.\n" +
  "18. 🔍 ЭЛЕМЕНТА НЕТ В index.html? — Проверь, не создаётся ли он ДИНАМИЧЕСКИ в JS:\n" +
  "   grep по sources/js/ на 'createElement', '.id =', 'setAttribute(\"id\"'. " +
  "Многие поля (например, #agentMaxSteps) создаются в renderXxxSettings() и их В ПРИНЦИПЕ не может быть в index.html.\n" +
  "19. 💾 RECALL_FILE — дешёвое чтение из кэша сессии. Используй его ВМЕСТО повторного read_file, " +
  "если файл уже был прочитан в этой сессии. Не тратит лимит чтения.\n" +
  '20. 🔎 БОЛЬШОЙ ФАЙЛ (>12 КБ) И НЕ ЗНАЕШЬ ГДЕ ПРАВКА — используй grep с параметром "context": 1 ' +
  "(вернёт 2 строки контекста). Это экономит 2-3 read_file на поиск.\n\n" +
  "Доступные действия (ровно одна из форм):\n" +
  '  {"action":"read_file","path":"..."}\n' +
  '  {"action":"read_file","path":"...","offset":12000,"limit":12000}\n' +
  '  {"action":"recall_file","path":"..."}\n' +
  '  {"action":"recall_file","path":"...","offset":12000,"limit":12000}\n' +
  '  {"action":"list_dir","path":"..."}\n' +
  '  {"action":"grep","pattern":"regex","path":"путь/к/файлу/или/папке"}\n' +
  '  {"action":"grep","pattern":"regex","path":"...","context":1}\n' +
  '  {"action":"run_shell","command":"..."}\n' +
  '  {"action":"apply_patch","path":"...","patches":[{"search":"...","replace":"..."}]}\n' +
  '  {"action":"write_file","path":"...","content":"..."}\n' +
  '  {"action":"verify_syntax","path":"..."}\n' +
  '  {"action":"selftest","only":"syntax,assets"}\n' +
  '  {"action":"done","message":"..."}\n\n' +
  "Детали действий:\n" +
  "- read_file — читает файл. Файлы до 12000 символов читаются ЦЕЛИКОМ. " +
  "Если > 12000 — вернёт '[ЧАСТЬ 1/N]', используй offset для продолжения.\n" +
  "- recall_file — дешёвая выдача содержимого файла ИЗ КЭША СЕССИИ (если он уже читался). " +
  "Не тратит лимит чтения. Для больших файлов (> 12000 симв.) поддерживает offset и limit — " +
  "бери ТОЛЬКО нужный фрагмент, а не весь файл: {\"action\":\"recall_file\",\"path\":\"...\",\"offset\":12000,\"limit\":12000}. " +
  "Если файла нет в кэше — вернёт подсказку.\n" +
  "- grep — ищет регулярку. В path — папка (рекурсивно) или файл. РАБОТАЕТ БЕЗ shell — можно искать по всему проекту. " +
  "По умолчанию возвращает по 1 строке контекста сверху/снизу (если матчей ≤ 20, иначе обрезает контекст).\n" +
  "- run_shell — выполняет shell-команду в корне проекта (таймаут 120с). WINDOWS: см. блок «ПЛАТФОРМА» — не используй sed/awk/head/tail/grep -C. " +
  "ИСПОЛЬЗУЙ для: запуска тестов (npm test), сборки (npm run build), установки пакетов (npm i), " +
  "git-командов (git status/diff/log), запуска скриптов через node. НЕ ИСПОЛЬЗУЙ для правки файлов — для этого apply_patch/write_file. " +
  "Опасные команды (rm -rf /, форматирование дисков) заблокированы.\n" +
  "- apply_patch — точечная правка СУЩЕСТВУЮЩЕГО файла. search должен встречаться РОВНО ОДИН РАЗ. " +
  "Требования к search: либо 2+ строки (минимум 15 символов), либо однострочник длиной ≥ 30 символов. " +
  "search КОПИРУЙ ИЗ ВЫВОДА read_file, а НЕ из памяти. Если файл менялся — перечитай ДРУГОЙ offset или recall_file.\n" +
  "- write_file — создание НОВЫХ файлов или полная перезапись (< 12000 символов).\n" +
  "- verify_syntax — детерминированная проверка (Node.js / JSON / HTML / CSS).\n" +
  "- selftest — встроенная самопроверка AICH (только когда открыт сам AICH): синтаксис всех JS, наличие ресурсов из index.html, " +
  "DOM-контракт (id из JS существуют в HTML или создаются динамически), баланс CSS, целостность конфига провайдеров, " +
  "fs/search/npm/git. Параметр only — список групп через запятую (например \"syntax,assets\"). " +
  "ВЫЗОВИ её после серии правок в самом AICH — это объективный сигнал «не сломал». " +
  "Для чужого проекта selftest не работает — там используй run_shell с его тестами.\n" +
  "- done — только когда задача реально выполнена. В message опиши конкретно ЧТО и В КАКОМ файле изменено.\n\n" +
  "🔬 ПРАВИЛО ПРОВЕРКИ: после изменения кода, который можно проверить (тесты, сборка, запуск скрипта) — " +
  "ВЫЗОВИ run_shell для проверки. Не заявляй 'готово', пока проверка не прошла. " +
  "Если проверка упала — проанализируй вывод и исправь.";
