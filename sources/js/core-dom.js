// sources/js/core-dom.js
// DOM-константы ядра. Все getElementById — здесь.
// Загружается первым из core-*.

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
const saveBtn = document.getElementById("saveBtn");
const selectionAnalyzeBtn = document.getElementById("selectionAnalyzeBtn");

// Просмотрщик изображений
const imageViewerEl = document.getElementById("imageViewer");
const imageViewerImgEl = document.getElementById("imageViewerImg");
const imageViewerInfoEl = document.getElementById("imageViewerInfo");

// Палитра команд
const commandPalette = document.getElementById("commandPalette");
const cpInput = document.getElementById("cpInput");
const cpList = document.getElementById("cpList");
