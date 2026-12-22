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

// Модель доступа (как в DSH): «Полный доступ» / «Только чтение».
let accessMode = "full";

// Флаг «Без подтверждений» (не спрашивать на write/shell).
let autoApproveEnabled = false;

// Уровень размышления: "low" | "medium" | "high" (как «Средний ▾» в KodaCode).
let reasoningLevel = "medium";

// Размышление модели (производный от reasoningLevel).
let thinkingEnabled = true;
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

// ─── Вложения активного файла в чат ───
// detachedChatFiles — активный файл, откреплённый крестиком на чипе:
// его код не уходит ИИ, пока пользователь не прикрепит обратно.
// manualChatAttachments — файлы, прикреплённые вручную через 📎
// (переживают переключение вкладок, пока вкладка открыта).
const detachedChatFiles = new Set();
const manualChatAttachments = new Set();

function isFileDetachedFromChat(path) {
  if (!path) return false;
  return detachedChatFiles.has(path);
}

// Используется для активного файла: снять с «откреплён».
function attachFileToChat(path) {
  if (!path) return;
  detachedChatFiles.delete(path);
  notifyChatAttachChanged();
}

// Используется для активного файла: открепить (и убрать из manual).
function detachFileFromChat(path) {
  if (!path) return;
  detachedChatFiles.add(path);
  manualChatAttachments.delete(path);
  notifyChatAttachChanged();
}

// Используется для НЕ-активных файлов: прикрепить/открепить вручную.
function attachFileManualOnly(path) {
  if (!path) return;
  manualChatAttachments.add(path);
  notifyChatAttachChanged();
}

function detachFileManualOnly(path) {
  if (!path) return;
  manualChatAttachments.delete(path);
  notifyChatAttachChanged();
}

function isManualAttachment(path) {
  return manualChatAttachments.has(path);
}

function clearDetachedChatFiles() {
  detachedChatFiles.clear();
  manualChatAttachments.clear();
  notifyChatAttachChanged();
}

function notifyChatAttachChanged() {
  try {
    if (typeof updateChatAttachChip === "function") updateChatAttachChip();
  } catch (e) {
    console.error("[attach] updateChatAttachChip:", e);
  }
  try {
    if (typeof updateTokenCounter === "function") updateTokenCounter();
  } catch (e) {
    console.error("[attach] updateTokenCounter:", e);
  }
}

// Единый список вложений: [{ path, content, isActive }].
// Активный файл (если не откреплён и не картинка) + все manual,
// без дублей. Содержимое активного — живое из редактора,
// неактивных — из tab.content (сохранённое при switchTab).
function getChatAttachments() {
  const result = [];
  const seen = new Set();
  const activeFile = typeof getActiveFile === "function" ? getActiveFile() : "";
  const isImage = typeof isActiveTabImage === "function" && isActiveTabImage();

  if (activeFile && !isImage && !isFileDetachedFromChat(activeFile)) {
    const content =
      typeof getEditorValue === "function" ? getEditorValue() || "" : "";
    result.push({ path: activeFile, content, isActive: true });
    seen.add(activeFile);
  }

  for (const path of [...manualChatAttachments]) {
    if (seen.has(path)) continue;
    // Учитываем root при поиске вкладки.
    const tab = openTabs.find(
      (t) => t.root === currentRoot && t.path === path && t.kind !== "image",
    );
    if (!tab) continue;
    let content = tab.content || "";
    if (path === activeFile && typeof getEditorValue === "function") {
      content = getEditorValue() || "";
    }
    result.push({ path, content, isActive: path === activeFile });
    seen.add(path);
  }

  return result;
}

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
