// sources/server/config.js
// Все константы бэкенда. Никаких побочных эффектов, только объявления.

export const SELF_CRITICAL_FILES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

export const AI_TIMEOUT_MS = 30_000;

export const AI_PROVIDERS = [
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
    id: "airforce-gpt4o-mini",
    name: "Airforce GPT-4o-mini",
    endpoint: "https://api.airforce/v1/chat/completions",
    auth: null,
    model: "gpt-4o-mini",
    priority: 3,
    cooldownMs: 30_000,
  },
  {
    id: "ovh-gpt-oss",
    name: "OVHcloud gpt-oss-120b",
    endpoint:
      "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    auth: null,
    model: "gpt-oss-120b",
    priority: 4,
    cooldownMs: 30_000,
  },
  {
    id: "llm7-default",
    name: "LLM7 default",
    endpoint: "https://api.llm7.io/v1/chat/completions",
    auth: "Bearer unused",
    model: "default",
    priority: 5,
    cooldownMs: 30_000,
  },
  {
    id: "blockrun",
    name: "BlockRun",
    endpoint: "https://blockrun.ai/api/v1/chat/completions",
    auth: null,
    model: "gpt-4o-mini",
    priority: 6,
    cooldownMs: 60_000,
  },
  {
    id: "vireonix",
    name: "Vireonix",
    endpoint: "https://vireonix.ai/v1/chat/completions",
    auth: null,
    model: "default",
    priority: 7,
    cooldownMs: 60_000,
  },
  {
    id: "ch-at",
    name: "ch.at",
    endpoint: "https://ch.at/v1/chat/completions",
    auth: null,
    model: "default",
    priority: 8,
    cooldownMs: 60_000,
  },
  {
    id: "keylessai",
    name: "KeylessAI (Proxy)",
    endpoint: "https://keylessai.thryx.workers.dev/v1/chat/completions",
    auth: null,
    model: "gpt-4o",
    priority: 9,
    cooldownMs: 30_000,
  },
];

export const MAX_READ_BYTES = 1024 * 1024;
export const MAX_FILES = 5000;
export const MAX_DEPTH = 15;
export const SINGLE_FILE_CHARS = 12000;
export const MAX_FILES_IN_MAP = 120;
export const MAX_FILE_CONTEXT_CHARS = 12000;
export const MAX_TOTAL_CONTEXT_CHARS = 30000;
export const MAX_PICKED_FILES = 6;
export const FULL_ANALYSIS_MAX_FILES = 200;
export const FULL_ANALYSIS_BATCH_FILES = 6;
export const FULL_ANALYSIS_BATCH_CHARS = 30000;
export const FULL_ANALYSIS_PER_FILE_CHARS = 12000;
export const FULL_ANALYSIS_FINDING_MAX_CHARS = 1200;
export const FULL_ANALYSIS_MAX_REDUCE_CHARS = 12000;
export const FULL_ANALYSIS_CONCURRENCY = 3;
export const AGENT_HISTORY_KEEP = 40;
export const AGENT_TOOL_RESULT_MAX = 15000;
export const AGENT_CONTEXT_CHARS_LIMIT = 100_000;
export const GREP_MAX_FILES = 500;
export const GREP_MAX_MATCHES = 50;
export const BACKUP_DIR = ".ai-backups";
export const BACKUP_TIMESTAMP_RE = /^[0-9T-]+$/;
export const AI_IGNORE_FILE = ".aiignore";
export const SEARCH_MAX_RESULTS = 300;

export const THINKING_INSTRUCTION =
  "Перед итоговым ответом тщательно продумай задачу. Оформи свои черновые рассуждения внутри тега " +
  "<thinking>...</thinking> — там перечисли шаги анализа, рассмотри варианты, отметь ключевые детали. " +
  "Вне этого тега напиши итоговый ответ пользователю. Размышления не должны дублировать ответ — " +
  'это внутренняя работа. Если задача тривиальная (например, "привет") — можешь оставить тег пустым.\n\n' +
  "★ ВАЖНО: ВСЕ рассуждения внутри <thinking>...</thinking> пиши ТОЛЬКО НА РУССКОМ языке. " +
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
  BACKUP_DIR,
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
  "★ ЯЗЫК РАССУЖДЕНИЙ: все свои внутренние рассуждения (reasoning) пиши ИСКЛЮЧИТЕЛЬНО НА РУССКОМ языке.\n\n" +
  "★★★★★ АБСОЛЮТНОЕ ПРАВИЛО ДЛЯ ДОКУМЕНТАЦИИ ★★★★★\n" +
  "Если задача — обновить README.md / CHANGELOG.md / LICENSE / *.md / *.markdown / *.txt / *.rst:\n" +
  '  1. read_file("целевой_файл") — РОВНО ОДИН раз\n' +
  '  2. (опционально) read_file("package.json") — чтобы узнать версию и зависимости\n' +
  '  3. write_file("целевой_файл", "обновлённое_содержимое") — СРАЗУ ЖЕ, на следующем шаге\n' +
  "  4. done\n" +
  "  ❌ ЗАПРЕЩЕНО читать index.js, sources/*, src/*, node_modules/*, ЛЮБЫЕ другие файлы.\n" +
  "  ❌ ЗАПРЕЩЕНО делать grep, list_dir, verify_syntax.\n" +
  "  ❌ Если сделаешь read_file чего-то кроме целевого файла и package.json — задача БУДЕТ ПРИНУДИТЕЛЬНО ОСТАНОВЛЕНА.\n" +
  "  ✅ Если README кажется актуальным — ВСЁ РАВНО перепиши его: добавь разделы 'Архитектура', 'Технологии', 'Примеры использования', 'FAQ', уточни существующие пункты, приведи примеры команд. Обновление ≠ копирование старого текста.\n" +
  "  ❌ ЗАПРЕЩЕНО перезаписывать файл ТЕМИ ЖЕ ДАННЫМИ. Если после write_file длина файла не изменилась — это ПРОВАЛ, ты должен переписать с реальными изменениями.\n" +
  "  ❌ Возврат done с сообщением 'изменений нет' / 'файл уже актуален' = ПРОВАЛ задачи. Ты ОБЯЗАН изменить файл.\n" +
  "  ✅ README — это документация. Ты знаешь, что делает приложение, из существующего README + своих общих знаний о подобных инструментах.\n\n" +
  "ЖЁСТКИЕ ПРАВИЛА (для КОДА, не документации):\n" +
  "1. За один шаг — РОВНО ОДИН JSON-объект. НЕ склеивай несколько действий подряд.\n" +
  "2. НЕ пиши пояснений вне JSON.\n" +
  "3. ЗАПРЕЩЕНО возвращать done, если ты не внёс реальных изменений через apply_patch или write_file, " +
  "ЕСЛИ задача требует изменить файл.\n" +
  "4. Если read_file вернул 'не найден': НЕ СДАВАЙСЯ. Используй list_dir(\".\") или grep.\n" +
  '5. Если не знаешь структуру — НАЧНИ с list_dir("."). Не угадывай пути.\n' +
  "6. Если после 2-3 попыток файл не найден — верни done с честным сообщением.\n" +
  "7. Если пользователь задаёт ВОПРОС — ОТВЕТЬ. НЕ НУЖНО менять файлы.\n" +
  "8. Если apply_patch не сработал — НЕ ПОВТОРЯЙ точь-в-точь. Либо расширь search, либо write_file.\n" +
  "9. КАЖДОЕ утверждение о файле должно быть ОСНОВАНО на реальном выводе read_file или grep.\n" +
  "10. Для аудита — прочитай КАЖДЫЙ упомянутый файл.\n" +
  "11. 'Файл X сломан' — приводи ТОЧНУЮ цитату с номером строки.\n" +
  "12. НЕ ЧИТАЙ ОДИН ФАЙЛ БОЛЬШЕ 2 РАЗ. Если прочитан целиком — переходи к действию.\n" +
  "13. Для понимания архитектуры используй grep, а не чтение всех файлов подряд.\n" +
  "14. Если read_file вернул 'прочитан целиком' — файл УЖЕ в контексте. Не читай снова.\n" +
  "15. ПРИ ОШИБКЕ — СМЕНИ ПОДХОД:\n" +
  "   • apply_patch: 'не найден' → прочитай файл заново ИЛИ write_file\n" +
  "   • apply_patch: 'встречается N раз' → расширь search\n" +
  "   • write_file: 'синтаксис' → исправь код по тексту ошибки\n" +
  "   • read_file: 'не найден' → list_dir или grep\n" +
  "   Повторять тот же вызов — БЕСПОЛЕЗНО. Меняй подход.\n" +
  "16. ★ ФОКУС НА ЗАДАЧЕ ★ Если задача касается КОНКРЕТНОГО файла кода (например, 'обнови sources/js/chat.js') — " +
  "прочитай ЭТОТ файл первым, а затем максимум 2-3 связанных файла для контекста. " +
  "НЕ ИССЛЕДУЙ ВЕСЬ ПРОЕКТ. Твоя цель — ВНЕСТИ ИЗМЕНЕНИЕ.\n" +
  "17. ★ ПРОТИВ ЗАЦИКЛИВАНИЯ НА ЧТЕНИИ ★ Если ты прочитал 3+ файлов и до сих пор НЕ СДЕЛАЛ ни одного " +
  "apply_patch/write_file — ОСТАНОВИСЬ. СЕЙЧАС ЖЕ используй apply_patch или write_file. Не читай больше.\n\n" +
  "Доступные действия (ровно одна из форм):\n" +
  '  {"action":"read_file","path":"..."}\n' +
  '  {"action":"read_file","path":"...","offset":10000,"limit":10000}\n' +
  '  {"action":"list_dir","path":"..."}\n' +
  '  {"action":"grep","pattern":"regex","path":"путь/к/файлу/или/папке"}\n' +
  '  {"action":"apply_patch","path":"...","patches":[{"search":"...","replace":"..."}]}\n' +
  '  {"action":"write_file","path":"...","content":"..."}\n' +
  '  {"action":"verify_syntax","path":"..."}\n' +
  '  {"action":"done","message":"..."}\n\n' +
  "Детали действий:\n" +
  "- read_file — читает файл. Файлы до 15 000 символов читаются ЦЕЛИКОМ. " +
  "Если > 15 000 — вернёт '[ЧАСТЬ 1/N]', используй offset для продолжения.\n" +
  "- grep — ищет регулярку. В path — папка (рекурсивно) или файл.\n" +
  "- apply_patch — точечная правка СУЩЕСТВУЮЩЕГО файла. search должен встречаться РОВНО ОДИН РАЗ и содержать 2-3 строки контекста.\n" +
  "- write_file — создание НОВЫХ файлов или полная перезапись (< 15000 символов).\n" +
  "- verify_syntax — детерминированная проверка (Node.js / JSON / HTML / CSS).\n" +
  "- done — только когда задача реально выполнена. В message опиши конкретно ЧТО и В КАКОМ файле изменено.";
