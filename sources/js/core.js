// sources/js/core.js
// Фундамент: hljs-smali, DOM, состояние, IPC, storage, sessions, звук.

hljs.registerLanguage("smali", function () {
  const INSTR =
    "nop move move/from16 move/16 move-wide move-wide/from16 move-wide/16 " +
    "move-object move-object/from16 move-object/16 move-result move-result-wide move-result-object " +
    "move-exception return return-void return-wide return-object const const/4 const/16 const/high16 " +
    "const-wide const-wide/16 const-wide/32 const-wide/high16 const-string const-string/jumbo " +
    "const-class const-method-handle const-method-type monitor-enter monitor-exit check-cast instance-of " +
    "array-length new-instance new-array filled-new-array filled-new-array/range fill-array-data throw " +
    "goto goto/16 goto/32 packed-switch sparse-switch cmpl-float cmpg-float cmpl-double cmpg-double " +
    "cmp-long if-eq if-ne if-lt if-ge if-gt if-le if-eqz if-nez if-ltz if-gez if-gtz if-lez " +
    "aget aget-wide aget-object aget-boolean aget-byte aget-char aget-short " +
    "aput aput-wide aput-object aput-boolean aput-byte aput-char aput-short " +
    "iget iget-wide iget-object iget-boolean iget-byte iget-char iget-short " +
    "iput iput-wide iput-object iput-boolean iput-byte iput-char iput-short " +
    "sget sget-wide sget-object sget-boolean sget-byte sget-char sget-short " +
    "sput sput-wide sput-object sput-boolean sput-byte sput-char sput-short " +
    "invoke-virtual invoke-super invoke-direct invoke-static invoke-interface " +
    "invoke-virtual/range invoke-super/range invoke-direct/range invoke-static/range invoke-interface/range " +
    "invoke-custom invoke-polymorphic invoke-polymorphic/range " +
    "neg-int not-int neg-long not-long neg-float neg-double " +
    "int-to-long int-to-float int-to-double long-to-int long-to-float long-to-double " +
    "float-to-int float-to-long float-to-double double-to-int double-to-long double-to-float " +
    "int-to-byte int-to-char int-to-short " +
    "add-int add-long add-float add-double sub-int sub-long sub-float sub-double " +
    "mul-int mul-long mul-float mul-double div-int div-long div-float div-double " +
    "rem-int rem-long rem-float rem-double and-int and-long or-int or-long xor-int xor-long " +
    "shl-int shl-long shr-int shr-long ushr-int ushr-long " +
    "add-int/2addr add-long/2addr add-float/2addr add-double/2addr " +
    "sub-int/2addr sub-long/2addr sub-float/2addr sub-double/2addr " +
    "mul-int/2addr mul-long/2addr mul-float/2addr mul-double/2addr " +
    "div-int/2addr div-long/2addr div-float/2addr div-double/2addr " +
    "rem-int/2addr rem-long/2addr rem-float/2addr rem-double/2addr " +
    "and-int/2addr and-long/2addr or-int/2addr or-long/2addr xor-int/2addr xor-long/2addr " +
    "shl-int/2addr shl-long/2addr shr-int/2addr shr-long/2addr ushr-int/2addr ushr-long/2addr " +
    "add-int/lit16 add-int/lit8 rsub-int rsub-int/lit8 " +
    "mul-int/lit16 mul-int/lit8 div-int/lit16 div-int/lit8 rem-int/lit16 rem-int/lit8 " +
    "and-int/lit16 and-int/lit8 or-int/lit16 or-int/lit8 xor-int/lit16 xor-int/lit8 " +
    "shl-int/lit8 shr-int/lit8 ushr-int/lit8";
  return {
    name: "Smali",
    aliases: ["dalvik"],
    case_insensitive: false,
    keywords: INSTR,
    contains: [
      hljs.COMMENT("#", "$"),
      { className: "string", begin: '"', end: '"', illegal: "\\n" },
      { className: "meta", begin: /^[ \t]*\.[a-zA-Z][a-zA-Z0-9_]*/ },
      { className: "symbol", begin: /:[a-zA-Z_][a-zA-Z0-9_]*/ },
      { className: "type", begin: /L[a-zA-Z0-9_/$]+;/ },
      {
        className: "number",
        variants: [
          { begin: /\b-?0x[0-9a-fA-F]+[LlSsTt]?\b/ },
          { begin: /\b-?\d+\.\d+([eE][+-]?\d+)?[fFdD]?\b/ },
          { begin: /\b-?\d+[LlSsTt]?\b/ },
        ],
      },
      { className: "variable", begin: /\b[vp]\d+\b/ },
    ],
  };
});

// ============ DOM ============
// Чат
const chatMessagesEl = document.getElementById("chatMessages");
const chatInputEl = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");
const cancelBtn = document.getElementById("cancelBtn");
const quickBtn = document.getElementById("quickBtn");
const fullBtn = document.getElementById("fullBtn");
const projectProgressEl = document.getElementById("projectProgress");
const agentModeSelectEl = document.getElementById("agentModeSelect");
const thinkToggleBtn = document.getElementById("thinkToggleBtn");
const tokenCounterEl = document.getElementById("tokenCounter");
const selfEditIndicator = document.getElementById("selfEditIndicator");
const restartBtn = document.getElementById("restartBtn");
const selftestBtn = document.getElementById("selftestBtn");
const sessionNameEl = document.getElementById("sessionName");
const sessionsListEl = document.getElementById("sessionsList");
const newChatBtn = document.getElementById("newChatBtn");
const agentSessionsEl = document.getElementById("agentSessions");

// Статус ИИ
const agentStatusSection = document.getElementById("agentStatusSection");
const agentStatusList = document.getElementById("agentStatusList");

// Раскладка / каркас
const railEl = document.getElementById("rail");
const layoutSwitcherEl = document.getElementById("layoutSwitcher");

// Проект / проводник
const projectSidebarEl = document.getElementById("projectSidebar");
const projectResizerEl = document.getElementById("projectResizer");
const fileListEl = document.getElementById("fileList");
const filterInput = document.getElementById("filterInput");
const rootPathEl = document.getElementById("rootPath");
const fileCountEl = document.getElementById("fileCount");

// Редактор
const editorTitle = document.getElementById("editorTitle");
const codeInput = document.getElementById("codeInput");
const codeMirrorHost = document.getElementById("codeMirrorHost");
const editorTabBar = document.getElementById("editorTabBar");
const structureBtn = document.getElementById("structureBtn");
const saveBtn = document.getElementById("saveBtn");
const selectionAnalyzeBtn = document.getElementById("selectionAnalyzeBtn");

// Просмотрщик изображений
const imageViewerEl = document.getElementById("imageViewer");
const imageViewerImgEl = document.getElementById("imageViewerImg");
const imageViewerInfoEl = document.getElementById("imageViewerInfo");

// XML-preview
const xmlPreviewBtn = document.getElementById("xmlPreviewBtn");
const xmlPreviewPanel = document.getElementById("xmlPreviewPanel");

// MD-preview
const mdPreviewBtn = document.getElementById("mdPreviewBtn");
const mdPreviewPanel = document.getElementById("mdPreviewPanel");

// Поиск (секция)
const searchQuery = document.getElementById("searchQuery");
const replaceQuery = document.getElementById("replaceQuery");
const searchCase = document.getElementById("searchCase");
const searchRegex = document.getElementById("searchRegex");
const searchWholeWord = document.getElementById("searchWholeWord");
const searchStatus = document.getElementById("searchStatus");
const replaceStatus = document.getElementById("replaceStatus");
const searchResults = document.getElementById("searchResults");
const replaceAllBtn = document.getElementById("replaceAllBtn");

// Git
const gitBranchEl = document.getElementById("gitBranch");
const gitFilesEl = document.getElementById("gitFiles");
const gitDiffTitleEl = document.getElementById("gitDiffTitle");
const gitDiffContentEl = document.getElementById("gitDiffContent");
const gitRefreshBtn = document.getElementById("gitRefreshBtn");

// Палитра команд
const commandPalette = document.getElementById("commandPalette");
const cpInput = document.getElementById("cpInput");
const cpList = document.getElementById("cpList");

// Структура файла
const structureModal = document.getElementById("structureModal");
const structureBody = document.getElementById("structureBody");
const structureTitle = document.getElementById("structureTitle");

// ============ State ============
const chatHistory = [];
let currentFiles = [];
let currentRoot = "";
let usedFiles = new Set();
let currentStructure = null;
let msgId = 0;
let expandedFolders = new Set();
let busy = false;
let agentRunning = false;
// Режим агента: "off" | "read" | "ask" | "auto"
//   read — только чтение файлов; ask — каждое изменение подтверждается;
//   auto — изменения выполняются сразу.
let agentMode = "off";
// Размышление модели (кнопка-переключатель в тулбаре ввода)
let thinkingEnabled = false;
let selfEdit = false;
let currentSessionId = "";
let savedSidebarWidth = null;
let savedGitSidebarWidth = null;
let savedAgentSessionsWidth = null;
let savedNpmScriptsHeight = null;
let savedGitHistoryHeight = null;
let savedAgentStatusHeight = null;
let savedAgentLogsHeight = null;

const SELF_CRITICAL_BASENAMES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

const pending = new Map();
const AGENT_HARD_LIMIT_DEFAULT = 40;
const AGENT_HARD_LIMIT_MAX = 300;
const AGENT_LOOP_WINDOW = 3;
const AGENT_CONTEXT_CHARS_LIMIT = 40_000;
const CHAT_INPUT_MAX_HEIGHT = 240;
const PATCH_PREVIEW_CHARS = 1200;
const TOKENS_WARN = 4000;
const TOKENS_DANGER = 8000;
const SUMMARY_KEEP_LAST = 6;

const IPC_TIMEOUT_MS = 3_600_000;

const STATE_SAVE_MAX_BYTES = 4 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
]);

const openTabs = [];
let activeTabIndex = -1;
let cmReady = false;
let progressTimer = null;
let progressStartedAt = 0;

// ============ Agent message queue (для доп. сообщений во время работы агента) ============
// Каждый элемент: { text: string, msgRef: object } — ссылка на сообщение в chatHistory.
// Заполняется в sendMessage(), вычитывается в цикле runAgent() на каждом шаге.
window.agentMessageQueue = [];

// ============ Rail badges ============
function showAgentRailBadge() {
  const badge = document.getElementById("agentRailBadge");
  if (badge) badge.style.display = "";
}
function hideAgentRailBadge() {
  const badge = document.getElementById("agentRailBadge");
  if (badge) badge.style.display = "none";
}
window.showAgentRailBadge = showAgentRailBadge;
window.hideAgentRailBadge = hideAgentRailBadge;

// ============ Helpers ============
// Выбор модели — кастомный дропдаун #modelSelect (data-model), в тулбаре чата
function getModelSelect() {
  return document.getElementById("modelSelect");
}
function getModel() {
  const el = getModelSelect();
  return (el && el.dataset.model) || "auto";
}
function setModel(value) {
  const el = getModelSelect();
  if (!el || !value) return;
  el.dataset.model = value;
  applyModelUI();
  if (typeof saveState === "function") saveState();
}
// Обновляет label кнопки и подсветку выбранного пункта
function applyModelUI() {
  const el = getModelSelect();
  if (!el) return;
  const value = getModel();
  const label = el.querySelector(".dd-label");
  el.querySelectorAll(".dd-item").forEach((item) => {
    const sel = item.dataset.value === value;
    item.classList.toggle("selected", sel);
    if (sel && label) label.textContent = item.dataset.base || item.textContent;
  });
}
function getPreferredProvider() {
  const v = getModel();
  if (v === "auto") return null;
  // Если выбранная модель выключена в настройках — считаем, что выбран auto
  const arr = window.ideSettings?.disabledProviders;
  if (Array.isArray(arr) && arr.includes(v)) return null;
  return v;
}
function getThinking() {
  return thinkingEnabled;
}
function getAgentMode() {
  return agentMode;
}
function getAutoApprove() {
  return agentMode === "auto";
}
function isAgentReadOnly() {
  return agentMode === "read";
}
function isAgentEnabled() {
  return agentMode !== "off";
}
function setAgentMode(mode) {
  if (!["off", "read", "ask", "auto"].includes(mode)) return;
  agentMode = mode;
  if (typeof updateAgentModeUI === "function") updateAgentModeUI();
  if (typeof updateChatAttachChip === "function") updateChatAttachChip();
}
// UI: кастомный дропдаун режима агента + кнопка размышления
const AGENT_MODE_LABELS = {
  off: "🤖 Агент выключен",
  read: "👓 Только чтение",
  ask: "✅ Запрашивать",
  auto: "⚡ Без подтверждений",
};
function updateAgentModeUI() {
  if (agentModeSelectEl) {
    agentModeSelectEl.dataset.mode = agentMode;
    const label = agentModeSelectEl.querySelector(".dd-label");
    if (label) label.textContent = AGENT_MODE_LABELS[agentMode] || agentMode;
    agentModeSelectEl.querySelectorAll(".dd-item").forEach((item) => {
      item.classList.toggle("selected", item.dataset.value === agentMode);
    });
  }
  if (thinkToggleBtn) {
    thinkToggleBtn.classList.toggle("active", thinkingEnabled);
    thinkToggleBtn.setAttribute(
      "aria-pressed",
      thinkingEnabled ? "true" : "false",
    );
  }
}
function getAgentHardLimit() {
  // 1) Живой DOM-элемент (#agentMaxSteps) — приоритет: если пользователь
  //    открыл подтаб «ИИ» в Настройках IDE, значение в input самое
  //    актуальное (change-событие могло ещё не отработать в localStorage).
  const el = document.getElementById("agentMaxSteps");
  if (el) {
    const val = parseInt(el.value, 10);
    if (Number.isFinite(val) && val >= 5) {
      return Math.min(val, AGENT_HARD_LIMIT_MAX);
    }
  }
  // 2) ИСПРАВЛЕНИЕ БАГА «лимит всегда 40»: DOM-элемента нет — читаем
  //    сохранённое значение из IDE-настроек (localStorage aich.ideSettings.v1).
  //    Раньше здесь всегда возвращался AGENT_HARD_LIMIT_DEFAULT (40),
  //    игнорируя выбор пользователя. Это происходило, если пользователь
  //    НЕ открывал подтаб «ИИ» в текущей сессии — а это 95% времени.
  const saved = Number(window.ideSettings && window.ideSettings.agentMaxSteps);
  if (Number.isFinite(saved) && saved >= 5) {
    return Math.min(saved, AGENT_HARD_LIMIT_MAX);
  }
  // 3) Совсем нет данных — безопасный дефолт.
  return AGENT_HARD_LIMIT_DEFAULT;
}

// Конфиг FreeLLMAPI (используется во всех AI-запросах)
function getFreeLlmApiConfig() {
  const s = window.ideSettings || {};
  if (!s.freeLlmApiEnabled) return null;
  const baseUrl = String(s.freeLlmApiBaseUrl || "").trim();
  const apiKey = String(s.freeLlmApiKey || "").trim();
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey };
}

function getExt(p) {
  const i = p.lastIndexOf(".");
  return i >= 0 ? p.slice(i).toLowerCase() : "";
}
function getActiveFile() {
  return activeTabIndex >= 0 ? openTabs[activeTabIndex]?.path || "" : "";
}
function getActiveTab() {
  return activeTabIndex >= 0 ? openTabs[activeTabIndex] : null;
}
function isDirty() {
  const t = getActiveTab();
  return t ? t.isDirty : false;
}
function badgeFor(p) {
  const ext = getExt(p);
  if (ext === ".smali") return { cls: "smali", label: "S" };
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs")
    return { cls: "js", label: "JS" };
  if (ext === ".ts") return { cls: "ts", label: "TS" };
  if (ext === ".tsx" || ext === ".jsx")
    return { cls: "ts", label: ext === ".jsx" ? "JX" : "TX" };
  if (ext === ".py") return { cls: "py", label: "PY" };
  if (ext === ".java") return { cls: "java", label: "J" };
  if (ext === ".json") return { cls: "json", label: "{}" };
  if (ext) return { cls: "other", label: ext.slice(1, 3).toUpperCase() };
  return { cls: "other", label: "·" };
}
function langFor(p) {
  const ext = getExt(p);
  if (ext === ".smali") return "smali";
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return "javascript";
  if (ext === ".ts") return "typescript";
  if (ext === ".jsx" || ext === ".tsx") return "javascript";
  if (ext === ".py") return "python";
  if (ext === ".java") return "java";
  if (ext === ".kt") return "kotlin";
  if (ext === ".cs") return "csharp";
  if (ext === ".go") return "go";
  if (ext === ".rs") return "rust";
  if (ext === ".c" || ext === ".h") return "c";
  if (ext === ".cpp" || ext === ".cc" || ext === ".hpp") return "cpp";
  if (ext === ".html" || ext === ".htm") return "xml";
  if (ext === ".css" || ext === ".scss" || ext === ".sass" || ext === ".less")
    return "css";
  if (ext === ".json") return "json";
  if (ext === ".xml") return "xml";
  if (ext === ".yml" || ext === ".yaml") return "yaml";
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".sh" || ext === ".bash") return "bash";
  if (ext === ".ps1") return "powershell";
  return null;
}

function xmlEscapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function xmlEscapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ============ Звук ============
function playNotificationSound() {
  const cfg = window.ideSettings || {};
  if (cfg.soundEnabled === false) return;
  const volume =
    typeof cfg.soundVolume === "number"
      ? Math.max(0, Math.min(1, cfg.soundVolume))
      : 0.08;
  if (volume <= 0) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {}
}

// ============ IPC ============
window.ipcCall = (action, payload = {}) =>
  new Promise((resolve) => {
    const id = ++msgId;

    const timeout = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({
          ok: false,
          data: "Таймаут ответа сервера (1 час). Провайдер завис или не отвечает.",
        });
      }
    }, IPC_TIMEOUT_MS);

    pending.set(id, { resolve, timeout });
    window.ipc.postMessage(JSON.stringify({ id, action, payload }));
  });

window.onIpcResponse = (id, ok, data) => {
  const item = pending.get(id);
  if (item) {
    clearTimeout(item.timeout);
    pending.delete(id);
    item.resolve({ ok, data });
  }
};

window.onIpcProgress = (id, phase, msg) => {
  // npm-скрипты: отдельный канал вывода (в модалку #npmRunOutput).
  if (phase === "npm-output") {
    if (typeof window._onNpmOutput === "function") {
      try {
        window._onNpmOutput(id, msg);
      } catch {}
    }
    return;
  }

  // Терминал: отдельный канал вывода (в секцию «Терминал»).
  if (phase === "terminal-output") {
    if (typeof window._onTerminalOutput === "function") {
      try {
        window._onTerminalOutput(id, msg);
      } catch {}
    }
    return;
  }

  // Logcat: отдельный канал вывода (в секцию «Logcat»).
  if (phase === "logcat-output") {
    if (typeof window._onLogcatOutput === "function") {
      try {
        window._onLogcatOutput(id, msg);
      } catch {}
    }
    return;
  }

  if (projectProgressEl) projectProgressEl.textContent = msg;

  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const m = chatHistory[i];
    if (m.role === "assistant" && m.isPending) {
      if (!m.progressLog) m.progressLog = [];
      const last = m.progressLog[m.progressLog.length - 1];
      if (last && last.text === msg) return;

      m.progressLog.push({ phase, text: msg });

      if (m.progressLog.length > 500) m.progressLog.shift();

      if (typeof replaceMessageAt === "function") {
        replaceMessageAt(i, m);
      }
      break;
    }
  }
};

// ============ Sessions ============
const SESSIONS_KEY = "aich.sessions.v1";

function loadSessions() {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
function saveSessions(sessions) {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
  } catch (e) {
    console.warn("saveSessions:", e);
  }
}
function createSession(name = "Новый чат") {
  const id = "s_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const session = {
    id,
    name,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const sessions = loadSessions();
  sessions.push(session);
  saveSessions(sessions);
  return session;
}
function ensureCurrentSession() {
  if (currentSessionId) {
    const sessions = loadSessions();
    if (sessions.find((s) => s.id === currentSessionId)) return;
  }
  const session = createSession();
  currentSessionId = session.id;
}
function saveCurrentChat() {
  if (!currentSessionId) return;
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === currentSessionId);
  if (!s) return;
  s.messages = chatHistory.slice();
  s.updatedAt = Date.now();
  if (!s.name || s.name === "Новый чат") {
    const firstUser = chatHistory.find((m) => m.role === "user");
    if (firstUser) s.name = firstUser.content.slice(0, 40).replace(/\n/g, " ");
  }
  saveSessions(sessions);
  if (sessionNameEl) sessionNameEl.textContent = s.name;
}
function loadSessionMessages(id) {
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === id);
  return s ? s.messages : [];
}

// ============ Storage ============
const STORAGE_KEY = "aich.state.v1";

function saveState() {
  try {
    saveCurrentChat();
    const state = {
      version: 1,
      savedAt: Date.now(),
      currentRoot,
      activeFile: getActiveFile(),
      openTabs: openTabs.map((t) => ({
        path: t.path,
        cursor: typeof t.cursor === "number" ? t.cursor : 0,
        kind: t.kind || "text",
        root: typeof t.root === "string" && t.root ? t.root : null,
      })),
      model: getModel(),
      agentMode,
      thinkMode: thinkingEnabled,
      agentMaxSteps: getAgentHardLimit(),
      currentSessionId,
      sidebarWidth: savedSidebarWidth,
      gitSidebarWidth: savedGitSidebarWidth,
      agentSessionsWidth: savedAgentSessionsWidth,
      npmScriptsHeight: savedNpmScriptsHeight,
      gitHistoryHeight: savedGitHistoryHeight,
      agentStatusHeight: savedAgentStatusHeight,
      agentLogsHeight: savedAgentLogsHeight,
      xmlPreviewOpen: !!xmlPreviewOpen,
      mdPreviewOpen: !!mdPreviewOpen,
    };
    const json = JSON.stringify(state);
    if (json.length > STATE_SAVE_MAX_BYTES) {
      console.warn(
        "saveState: state превышает " +
          (STATE_SAVE_MAX_BYTES / 1024 / 1024).toFixed(1) +
          " MB — пропуск записи",
      );
      return;
    }
    localStorage.setItem(STORAGE_KEY, json);
  } catch (e) {
    console.warn("Save state:", e);
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || state.version !== 1) return null;
    return state;
  } catch {
    return null;
  }
}

async function restoreSession() {
  const saved = loadState();

  if (saved && saved.currentSessionId) {
    const sessions = loadSessions();
    if (sessions.find((s) => s.id === saved.currentSessionId)) {
      currentSessionId = saved.currentSessionId;
    }
  }
  if (!currentSessionId) {
    if (saved && Array.isArray(saved.chatHistory) && saved.chatHistory.length) {
      const session = createSession();
      session.messages = saved.chatHistory;
      const sessions = loadSessions();
      const idx = sessions.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        sessions[idx].messages = saved.chatHistory;
        saveSessions(sessions);
      }
      currentSessionId = session.id;
    } else {
      ensureCurrentSession();
    }
  }

  const messages = loadSessionMessages(currentSessionId);
  if (messages.length) {
    chatHistory.length = 0;
    for (const m of messages) {
      if (m && m.kind === "agent-action" && m.status === "pending") {
        m.status = "denied";
        m.resultText = "Прервано перезапуском";
      } else if (m && m.role === "assistant" && m.isPending) {
        m.isPending = false;
        m.isError = true;
        if (!String(m.content || "").trim()) {
          m.content = "(прервано перезапуском)";
        }
      }
      // Сохранённые "isQueued" флаги сбрасываем — при рестарте очередь пуста.
      if (m && m.isQueued) delete m.isQueued;
      chatHistory.push(m);
    }
    renderChat();
  }

  renderSessionsList();

  const sessions = loadSessions();
  const cur = sessions.find((s) => s.id === currentSessionId);
  if (cur && sessionNameEl) sessionNameEl.textContent = cur.name;

  if (!saved) return;

  if (Number.isFinite(saved.sidebarWidth) && saved.sidebarWidth > 0) {
    const w = Math.max(220, Math.min(600, saved.sidebarWidth));
    savedSidebarWidth = w;
    if (projectSidebarEl) projectSidebarEl.style.width = w + "px";
  }
  if (Number.isFinite(saved.gitSidebarWidth) && saved.gitSidebarWidth > 0) {
    const w = Math.max(220, Math.min(500, saved.gitSidebarWidth));
    savedGitSidebarWidth = w;
    const el = document.getElementById("gitSidebar");
    if (el) el.style.width = w + "px";
  }
  if (
    Number.isFinite(saved.agentSessionsWidth) &&
    saved.agentSessionsWidth > 0
  ) {
    const w = Math.max(180, Math.min(400, saved.agentSessionsWidth));
    savedAgentSessionsWidth = w;
    const el = document.getElementById("agentSessions");
    if (el) el.style.width = w + "px";
  }
  if (Number.isFinite(saved.npmScriptsHeight) && saved.npmScriptsHeight > 0) {
    savedNpmScriptsHeight = saved.npmScriptsHeight;
  }
  if (Number.isFinite(saved.gitHistoryHeight) && saved.gitHistoryHeight > 0) {
    savedGitHistoryHeight = saved.gitHistoryHeight;
  }
  if (Number.isFinite(saved.agentStatusHeight) && saved.agentStatusHeight > 0) {
    savedAgentStatusHeight = saved.agentStatusHeight;
  }
  if (Number.isFinite(saved.agentLogsHeight) && saved.agentLogsHeight > 0) {
    savedAgentLogsHeight = saved.agentLogsHeight;
  }

  const ms = getModelSelect();
  if (
    ms &&
    saved.model &&
    [...ms.querySelectorAll(".dd-item")].some(
      (o) => o.dataset.value === saved.model,
    )
  ) {
    ms.dataset.model = saved.model;
    applyModelUI();
  }
  if (saved.agentMaxSteps) {
    const el = document.getElementById("agentMaxSteps");
    if (el) el.value = String(saved.agentMaxSteps);
  }
  if (["off", "read", "ask", "auto"].includes(saved.agentMode)) {
    setAgentMode(saved.agentMode);
  } else if (saved.agentMode === true) {
    setAgentMode(saved.autoApprove ? "auto" : "ask");
  }
  if (saved.thinkMode) {
    thinkingEnabled = true;
    if (typeof updateAgentModeUI === "function") updateAgentModeUI();
  }

  if (saved.xmlPreviewOpen) {
    xmlPreviewOpen = true;
  }
  if (saved.mdPreviewOpen) {
    mdPreviewOpen = true;
  }

  if (saved.currentRoot) {
    try {
      await loadRoot(saved.currentRoot, { silent: true });
    } catch (e) {
      console.warn("Restore project:", e);
    }
  }

  const wantedTabs = Array.isArray(saved.openTabs)
    ? saved.openTabs
    : saved.activeFile
      ? [{ path: saved.activeFile, cursor: 0 }]
      : [];

  const cursorMap = new Map();
  for (const t of wantedTabs) {
    if (t && t.path && typeof t.cursor === "number") {
      cursorMap.set(t.path, t.cursor);
    }
  }

  for (const t of wantedTabs) {
    if (!t || !t.path) continue;
    if (t.root === null) {
      try {
        if (typeof openExternalFile === "function") {
          try {
            await window.ipcCall("register-allowed-path", { path: t.path });
          } catch (e) {
            console.warn("register-allowed-path:", e);
          }
          await openExternalFile(t.path);
        }
      } catch (e) {
        console.warn("Restore external tab:", e);
      }
      continue;
    }
    if (!saved.currentRoot) continue;
    if (typeof t.root === "string" && t.root && t.root !== saved.currentRoot)
      continue;
    const stillExists = currentFiles.some((f) => f.path === t.path);
    if (!stillExists) continue;
    await openFile(t.path, { skipDirtyCheck: true });
  }

  for (const tab of openTabs) {
    if (cursorMap.has(tab.path)) tab.cursor = cursorMap.get(tab.path);
  }

  if (saved.activeFile) {
    const idx = openTabs.findIndex((x) => x.path === saved.activeFile);
    if (idx >= 0) {
      activeTabIndex = idx;
      restoreTabState(idx);
      updateContextUI();
      renderTabBar();
      saveState();
    }
  }
}
