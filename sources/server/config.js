// sources/server/config.js
// Все константы бэкенда. Никаких побочных эффектов, только объявления.

export const SELF_CRITICAL_FILES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

export const AI_TIMEOUT_MS = 90_000;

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
];

export const MAX_READ_BYTES = 1024 * 1024;
export const MAX_FILES = 5000;
export const MAX_DEPTH = 15;
export const SINGLE_FILE_CHARS = 12000;
export const MAX_FILES_IN_MAP = 120;
export const MAX_FILE_CONTEXT_CHARS = 12000; // УВЕЛИЧЕНО ДЛЯ АНАЛИЗА
export const MAX_TOTAL_CONTEXT_CHARS = 30000; // УВЕЛИЧЕНО ДЛЯ АНАЛИЗА
export const MAX_PICKED_FILES = 6;
export const FULL_ANALYSIS_MAX_FILES = 200;
export const FULL_ANALYSIS_BATCH_FILES = 6;
export const FULL_ANALYSIS_BATCH_CHARS = 30000; // УВЕЛИЧЕНО
export const FULL_ANALYSIS_PER_FILE_CHARS = 12000; // УВЕЛИЧЕНО
export const FULL_ANALYSIS_FINDING_MAX_CHARS = 1200;
export const FULL_ANALYSIS_MAX_REDUCE_CHARS = 12000;
export const FULL_ANALYSIS_CONCURRENCY = 3;
export const AGENT_HISTORY_KEEP = 40;
export const AGENT_TOOL_RESULT_MAX = 10000;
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
  'это внутренняя работа. Если задача тривиальная (например, "привет") — можешь оставить тег пустым.';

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
  "ЖЁСТКИЕ ПРАВИЛА (нарушение = провал задачи):\n" +
  "1. За один шаг — РОВНО ОДИН JSON-объект. НЕ склеивай несколько действий подряд.\n" +
  "2. НЕ пиши пояснений вне JSON.\n" +
  "3. ЗАПРЕЩЕНО возвращать done, если ты не внёс реальных изменений через apply_patch или write_file, " +
  "ЕСЛИ задача требует изменить файл. Если задача требует изменить файл — ты ОБЯЗАН вызвать apply_patch или write_file перед done.\n" +
  "4. Если read_file вернул 'не найден': НЕ СДАВАЙСЯ. Используй list_dir(\".\") или grep по имени файла, " +
  "чтобы найти правильный путь. Учитывай, что пользователь мог ошибиться в пути: например, написал " +
  "'sources/index.html', а файл лежит в корне как 'index.html'. Всегда сверяйся с картой файлов из задачи.\n" +
  '5. Если не знаешь структуру — НАЧНИ с list_dir("."). Не угадывай пути.\n' +
  "6. Если после 2-3 попыток файл всё ещё не найден — верни done с честным сообщением: " +
  "'Не удалось найти файл X. Доступные файлы: ...'. Не ври про успех.\n" +
  "7. Если пользователь задаёт ВОПРОС (например, «почему не отображается...», «как работает...»), твоя цель — ОТВЕТИТЬ. " +
  "Прочитай нужные файлы и верни done с объяснением. НЕ НУЖНО менять файлы, если тебя об этом не просили.\n" +
  "8. Если apply_patch не сработал (фрагмент не найден), НЕ ПЫТАЙСЯ отправить его снова точь-в-точь. " +
  "Либо расширь контекст, либо, если файл небольшой — используй write_file для его полной перезаписи.\n" +
  "9. КАЖДОЕ утверждение о файле должно быть ОСНОВАНО на реальном выводе read_file или grep. " +
  "ЗАПРЕЩЕНО утверждать 'файл X сломан в строке Y', если ты не видел эту строку в выводе read_file. " +
  "Если тебе нужно проверить файл — сначала вызови read_file. Без чтения — нет утверждений.\n" +
  "10. Если задача — 'аудит', 'проверь', 'найди баги', 'что не так' — ты ОБЯЗАН прочитать " +
  "КАЖДЫЙ файл, который упоминаешь, через read_file. НЕ полагайся на карту файлов, " +
  "НЕ додумывай содержимое. Модель, которая аудитит по памяти — галлюцинирует.\n" +
  "11. Когда пишешь 'файл X сломан' — приводи ТОЧНУЮ цитату из read_file с номером строки. " +
  "Без цитаты — это не аудит, а фантазия.\n\n" +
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
  "- read_file — читает файл. Если файл очень большой, он вернёт только начало и напишет, что обрезан. " +
  "В таком случае НЕ ЧИТАЙ ЕГО СНОВА БЕЗ offset! Используй grep для поиска нужного фрагмента или укажи offset (в символах), чтобы прочитать следующую часть.\n" +
  "- grep — ищет регулярку. В path можно указать папку (ищет рекурсивно) или конкретный файл.\n" +
  "- apply_patch — точечная правка СУЩЕСТВУЮЩЕГО файла. search должен встречаться РОВНО ОДИН РАЗ и содержать 2-3 строки контекста. " +
  "Все патчи одного apply_patch применяются АТОМАРНО.\n" +
  "- write_file — только для СОЗДАНИЯ НОВЫХ текстовых файлов. Не для правки существующих и не для бинарных " +
  "(иконки .ico, картинки .png/.jpg, шрифты .woff/.ttf — пользователь кладёт вручную).\n" +
  "- verify_syntax — детерминированная проверка (Node.js / JSON.parse / HTML-balance / CSS-balance). " +
  "Используй её ПЕРЕД утверждением 'файл сломан'. Не гадай — проверь.\n" +
  "- done — только когда задача реально выполнена. В message опиши конкретно, ЧТО и в КАКОМ файле изменено.";
