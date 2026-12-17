// sources/js/core-state.js
// Глобальное состояние ядра + константы лимитов.

const chatHistory = [];
let currentFiles = [];
let currentRoot = "";
let usedFiles = new Set();
let msgId = 0;
let expandedFolders = new Set();
let busy = false;
let agentRunning = false;

// Режим агента: "off" | "read" | "ask" | "auto"
let agentMode = "off";

// Размышление модели
let thinkingEnabled = false;
let selfEdit = false;
let currentSessionId = "";

let savedSidebarWidth = null;
let savedAgentSessionsWidth = null;
let savedAgentStatusHeight = null;
let savedAgentLogsHeight = null;

// Открытые вкладки редактора
const openTabs = [];
let activeTabIndex = -1;
let cmReady = false;
let progressTimer = null;
let progressStartedAt = 0;

// Очередь доп. сообщений во время работы агента.
// Каждый элемент: { text: string, msgRef: object } — ссылка на сообщение в chatHistory.
window.agentMessageQueue = [];

// Критичные файлы AICH: их правка требует перезапуска приложения
const SELF_CRITICAL_BASENAMES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

// Ожидающие IPC-запросы: id → { resolve, timeout }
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

// ─── Rail badges ───
function showAgentRailBadge() {
  const badge = document.getElementById("agentRailBadge");
  if (badge) badge.style.display = "";
}
function hideAgentRailBadge() {
  const badge = document.getElementById("agentRailBadge");
  if (badge) badge.style.display = "none";
}

// Индикатор «ИИ работает» — пульсирующая точка на кнопке раздела «ИИ» в рельсе.
// Вызывается из setBusy(true/false) в chat.js — покрывает и обычный чат, и агента,
// и regenerate, и summarize.
function setAgentRailRunning(isRunning) {
  const railBtn = document.querySelector('.rail-btn[data-section="agent"]');
  if (!railBtn) return;
  railBtn.classList.toggle("agent-running", !!isRunning);
  if (isRunning) {
    const badge = document.getElementById("agentRailBadge");
    if (badge) badge.style.display = "none";
  }
}

window.showAgentRailBadge = showAgentRailBadge;
window.hideAgentRailBadge = hideAgentRailBadge;
window.setAgentRailRunning = setAgentRailRunning;
