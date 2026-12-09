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
      { className: "type", begin: /L[a-zA-Z0-9_\/$]+;/ },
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
const chatMessagesEl = document.getElementById("chatMessages");
const chatInputEl = document.getElementById("chatInput");
const modelSelectEl = document.getElementById("modelSelect");
const sendBtn = document.getElementById("sendBtn");
const cancelBtn = document.getElementById("cancelBtn");
const quickBtn = document.getElementById("quickBtn");
const fullBtn = document.getElementById("fullBtn");
const projectProgressEl = document.getElementById("projectProgress");
const contextFileEl = document.getElementById("contextFile");
const openEditorBtn = document.getElementById("openEditorBtn");
const clearContextBtn = document.getElementById("clearContextBtn");
const agentModeEl = document.getElementById("agentMode");
const agentToggleLabel = document.getElementById("agentToggleLabel");
const thinkModeEl = document.getElementById("thinkMode");
const thinkToggleLabel = document.getElementById("thinkToggleLabel");
const sidebarEl = document.getElementById("sidebar");
const sidebarToggleEl = document.getElementById("sidebarToggle");
const resizerEl = document.getElementById("resizer");

const editorModal = document.getElementById("editorModal");
const editorTitle = document.getElementById("editorTitle");
const codeInput = document.getElementById("codeInput");
const codeView = document.getElementById("codeView");
const codeViewCode = codeView.querySelector("code");
const editModeBtn = document.getElementById("editModeBtn");
const viewModeBtn = document.getElementById("viewModeBtn");
const structureBtn = document.getElementById("structureBtn");
const saveBtn = document.getElementById("saveBtn");

const projectHistoryBtn = document.getElementById("projectHistoryBtn");
const projectHistoryModal = document.getElementById("projectHistoryModal");
const phFilterInput = document.getElementById("phFilterInput");
const phSnapshotsEl = document.getElementById("phSnapshots");
const phDiffTitle = document.getElementById("phDiffTitle");
const phDiffContent = document.getElementById("phDiffContent");
const phRestoreBtn = document.getElementById("phRestoreBtn");

const structureModal = document.getElementById("structureModal");
const structureBody = document.getElementById("structureBody");
const structureTitle = document.getElementById("structureTitle");

const fileListEl = document.getElementById("fileList");
const filterInput = document.getElementById("filterInput");
const rootPathEl = document.getElementById("rootPath");
const fileCountEl = document.getElementById("fileCount");

// ============ Состояние ============
const chatHistory = [];
let currentFiles = [];
let currentRoot = "";
let activeFile = "";
let usedFiles = new Set();
let viewMode = "edit";
let currentStructure = null;
let msgId = 0;
let expandedFolders = new Set();
let busy = false;
let agentRunning = false;
let isDirty = false;
let projectSnapshots = [];
let selectedSnapshotTimestamp = null;
let selectedSnapshotPath = null;
const expandedSnapshots = new Set();
const pending = new Map();
const MAX_RENDERED = 3000;
const AGENT_MAX_STEPS = 10;
const CHAT_INPUT_MAX_HEIGHT = 240;
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 600;
const PATCH_PREVIEW_CHARS = 1200;
const MAX_DIFF_LINES = 2000;

// ============ Сохранение состояния ============
const STORAGE_KEY = "aich.state.v1";
const MAX_SAVED_MESSAGES = 100;
const MAX_SAVED_REASONING = 5000;

function saveState() {
  try {
    const state = {
      version: 1,
      savedAt: Date.now(),
      currentRoot,
      activeFile,
      model: modelSelectEl.value,
      agentMode: agentModeEl.checked,
      thinkMode: thinkModeEl.checked,
      sidebarCollapsed: sidebarEl.classList.contains("collapsed"),
      sidebarWidth: sidebarEl.style.width || null,
      chatHistory: chatHistory
        .filter((m) => m.kind !== "agent-action" && !m.isPending)
        .slice(-MAX_SAVED_MESSAGES)
        .map((m) => ({
          role: m.role,
          content: m.content,
          timestamp: m.timestamp,
          isError: m.isError || false,
          filesUsed: m.filesUsed || undefined,
          provider: m.provider || undefined,
          reasoning: m.reasoning
            ? m.reasoning.length > MAX_SAVED_REASONING
              ? m.reasoning.slice(0, MAX_SAVED_REASONING) +
                "\n... (обрезано при сохранении)"
              : m.reasoning
            : undefined,
        })),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("Не удалось сохранить состояние:", e);
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || state.version !== 1) return null;
    return state;
  } catch (e) {
    console.warn("Не удалось прочитать состояние:", e);
    return null;
  }
}

async function restoreSession() {
  const saved = loadState();
  if (!saved) return;

  if (saved.sidebarWidth) {
    const w = parseInt(saved.sidebarWidth, 10);
    if (Number.isFinite(w) && w >= SIDEBAR_MIN_WIDTH) {
      const maxByWindow = Math.floor(window.innerWidth * 0.6);
      const clamped = Math.min(
        Math.max(w, SIDEBAR_MIN_WIDTH),
        Math.min(SIDEBAR_MAX_WIDTH, maxByWindow),
      );
      sidebarEl.style.width = clamped + "px";
    }
  }

  if (
    saved.model &&
    [...modelSelectEl.options].some((o) => o.value === saved.model)
  ) {
    modelSelectEl.value = saved.model;
  }
  if (saved.agentMode) {
    agentModeEl.checked = true;
    agentToggleLabel.classList.add("active");
    chatInputEl.placeholder =
      'Опишите задачу для агента (например: "добавь функцию логирования в src/utils.js")…';
  }
  if (saved.thinkMode) {
    thinkModeEl.checked = true;
    thinkToggleLabel.classList.add("active");
  }
  if (saved.sidebarCollapsed) {
    sidebarEl.classList.add("collapsed");
    sidebarToggleEl.textContent = "▶";
    sidebarToggleEl.title = "Показать панель файлов";
  }

  if (Array.isArray(saved.chatHistory) && saved.chatHistory.length) {
    for (const m of saved.chatHistory) {
      chatHistory.push(m);
    }
    renderChat();
  }

  if (saved.currentRoot) {
    try {
      await loadRoot(saved.currentRoot, { silent: true });
      if (saved.activeFile) {
        const stillExists = currentFiles.some(
          (f) => f.path === saved.activeFile,
        );
        if (stillExists) {
          await openFile(saved.activeFile, { skipDirtyCheck: true });
        }
      }
    } catch (e) {
      console.warn("Не удалось восстановить папку:", e);
    }
  }
}

window.ipcCall = (action, payload = {}) =>
  new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    window.ipc.postMessage(JSON.stringify({ id, action, payload }));
  });

window.onIpcResponse = (id, ok, data) => {
  const resolve = pending.get(id);
  if (resolve) {
    pending.delete(id);
    resolve({ ok, data });
  }
};

window.onIpcProgress = (id, phase, msg) => {
  projectProgressEl.textContent = msg;
};

// ============ Resizer ============
function setupSidebarResizer() {
  if (!resizerEl) return;
  let dragging = false;
  let startX = 0;
  let startWidth = 0;

  resizerEl.addEventListener("mousedown", (e) => {
    if (sidebarEl.classList.contains("collapsed")) return;
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startWidth = sidebarEl.offsetWidth;
    document.body.classList.add("resizing");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const delta = e.clientX - startX;
    const maxByWindow = Math.floor(window.innerWidth * 0.6);
    const maxAllowed = Math.min(SIDEBAR_MAX_WIDTH, maxByWindow);
    let newWidth = startWidth + delta;
    newWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxAllowed, newWidth));
    sidebarEl.style.width = newWidth + "px";
  });

  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove("resizing");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    saveState();
  });
}

function toggleSidebar() {
  const collapsed = sidebarEl.classList.toggle("collapsed");
  sidebarToggleEl.textContent = collapsed ? "▶" : "◀";
  sidebarToggleEl.title = collapsed
    ? "Показать панель файлов"
    : "Скрыть панель файлов";
  saveState();
}

function getPreferredProvider() {
  const v = modelSelectEl.value;
  return v === "auto" ? null : v;
}
function getThinking() {
  return thinkModeEl.checked;
}

function getExt(p) {
  const i = p.lastIndexOf(".");
  return i >= 0 ? p.slice(i).toLowerCase() : "";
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

async function pickFolder() {
  if (isDirty && activeFile) {
    if (
      !confirm(
        `В файле ${activeFile} есть несохранённые изменения. Сменить проект?`,
      )
    )
      return;
  }
  const res = await window.ipcCall("pick-folder");
  if (!res.ok) {
    alert("Ошибка выбора проекта: " + res.data);
    return;
  }
  await loadRoot(res.data);
  saveState();
}

async function loadRoot(root, opts = {}) {
  const silent = !!opts.silent;
  currentRoot = root;
  rootPathEl.textContent = root;
  rootPathEl.title = root;
  currentFiles = [];
  activeFile = "";
  isDirty = false;
  usedFiles.clear();
  expandedFolders.clear();
  fileListEl.innerHTML = "";
  clearContextUI();
  fileCountEl.textContent = "Загрузка...";

  const res = await window.ipcCall("list-files", { root });
  if (!res.ok) {
    fileCountEl.textContent = "";
    if (!silent) alert("Не удалось прочитать папку: " + res.data);
    currentRoot = "";
    rootPathEl.textContent = "";
    updateContextUI();
    throw new Error(res.data);
  }
  currentFiles = res.data;
  fileCountEl.textContent = `${currentFiles.length} файлов`;
  renderFileList();
  updateContextUI();
  saveState();
}

function buildTree(files) {
  const root = { children: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      if (!node.children.has(parts[i])) {
        node.children.set(parts[i], {
          type: "folder",
          name: parts[i],
          path: acc,
          children: new Map(),
        });
      }
      node = node.children.get(parts[i]);
    }
    const name = parts[parts.length - 1];
    node.children.set(name, {
      type: "file",
      name,
      path: file.path,
      size: file.size,
    });
  }
  return root;
}

function renderFileList() {
  const q = filterInput.value.trim().toLowerCase();
  const filteredFiles = currentFiles.filter(
    (f) => !q || f.path.toLowerCase().includes(q),
  );
  const tree = buildTree(filteredFiles);
  const autoExpand = q.length > 0;
  fileListEl.innerHTML = "";
  const ctx = { rendered: 0 };
  renderNode(tree, 0, fileListEl, autoExpand, ctx);
}

function renderNode(node, depth, parent, autoExpand, ctx) {
  if (ctx.rendered >= MAX_RENDERED) return;
  const children = [...node.children.values()].sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
    });
  });
  for (const child of children) {
    if (ctx.rendered >= MAX_RENDERED) return;
    ctx.rendered++;
    if (child.type === "folder") {
      const isExpanded = autoExpand || expandedFolders.has(child.path);
      const li = document.createElement("li");
      li.className = "tree-item tree-folder";
      li.style.paddingLeft = 6 + depth * 14 + "px";
      li.title = child.path;
      const twisty = document.createElement("span");
      twisty.className = "twisty";
      twisty.textContent = isExpanded ? "▼" : "▶";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(twisty);
      li.appendChild(name);
      li.onclick = (e) => {
        e.stopPropagation();
        if (expandedFolders.has(child.path)) expandedFolders.delete(child.path);
        else expandedFolders.add(child.path);
        renderFileList();
      };
      parent.appendChild(li);
      if (isExpanded) renderNode(child, depth + 1, parent, autoExpand, ctx);
    } else {
      const li = document.createElement("li");
      li.className = "tree-item tree-file";
      li.style.paddingLeft = 6 + depth * 14 + 14 + "px";
      li.dataset.path = child.path;
      const spacer = document.createElement("span");
      spacer.className = "twisty invisible";
      li.appendChild(spacer);
      const badge = badgeFor(child.path);
      const b = document.createElement("span");
      b.className = "badge " + badge.cls;
      b.textContent = badge.label;
      li.appendChild(b);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(name);
      li.title = `${child.path}\n${(child.size / 1024).toFixed(1)} KB`;
      if (child.path === activeFile) li.classList.add("active");
      if (usedFiles.has(child.path)) li.classList.add("used");
      li.onclick = (e) => {
        e.stopPropagation();
        openFile(child.path);
      };
      parent.appendChild(li);
    }
  }
}

function expandAll() {
  for (const f of currentFiles) {
    const parts = f.path.split("/");
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      expandedFolders.add(acc);
    }
  }
  renderFileList();
}
function collapseAll() {
  expandedFolders.clear();
  renderFileList();
}
function expandPathTo(relPath) {
  const parts = relPath.split("/");
  let acc = "";
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? acc + "/" + parts[i] : parts[i];
    expandedFolders.add(acc);
  }
}

async function openFile(relPath, opts = {}) {
  const skipDirtyCheck = !!opts.skipDirtyCheck;
  if (!skipDirtyCheck && isDirty && activeFile && relPath !== activeFile) {
    if (
      !confirm(
        `В файле ${activeFile} есть несохранённые изменения. Открыть другой файл?`,
      )
    )
      return;
  }
  const res = await window.ipcCall("read-file", {
    root: currentRoot,
    path: relPath,
  });
  if (!res.ok) {
    alert("Ошибка чтения: " + res.data);
    return;
  }
  codeInput.value = res.data;
  activeFile = relPath;
  isDirty = false;
  const isSmali = getExt(relPath) === ".smali";
  structureBtn.style.display = isSmali ? "" : "none";
  currentStructure = isSmali ? parseSmaliStructure(res.data) : null;
  setViewMode(isSmali ? "view" : "edit");
  updateContextUI();
  expandPathTo(relPath);
  renderFileList();
  saveState();
  requestAnimationFrame(() => {
    const activeEl = fileListEl.querySelector("li.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  });
}

function updateEditorTitle() {
  if (activeFile) {
    editorTitle.textContent = activeFile + (isDirty ? " *" : "");
    saveBtn.disabled = !isDirty;
  } else {
    editorTitle.textContent = "Редактор";
    saveBtn.disabled = true;
  }
}

function setDirty(dirty) {
  if (isDirty === dirty) return;
  isDirty = dirty;
  updateEditorTitle();
}

function updateContextUI() {
  if (activeFile) {
    contextFileEl.textContent = activeFile;
    contextFileEl.classList.remove("empty");
    openEditorBtn.disabled = false;
    clearContextBtn.disabled = false;
  } else {
    contextFileEl.textContent = "файл не выбран";
    contextFileEl.classList.add("empty");
    openEditorBtn.disabled = true;
    clearContextBtn.disabled = true;
  }
  updateEditorTitle();
  if (projectHistoryBtn) projectHistoryBtn.disabled = !currentRoot;
}

function clearContextUI() {
  activeFile = "";
  isDirty = false;
  codeInput.value = "";
  currentStructure = null;
  structureBtn.style.display = "none";
  updateContextUI();
}

function clearContext() {
  if (isDirty && activeFile) {
    if (
      !confirm(
        `В файле ${activeFile} есть несохранённые изменения. Убрать его из контекста?`,
      )
    )
      return;
  }
  clearContextUI();
  renderFileList();
  saveState();
}
function openEditorModal() {
  if (activeFile) editorModal.classList.add("open");
}

async function closeEditorModal() {
  if (isDirty && activeFile) {
    if (
      !confirm(
        `В файле ${activeFile} есть несохранённые изменения. Закрыть без сохранения?`,
      )
    )
      return;
    await revertToSaved();
  }
  editorModal.classList.remove("open");
}

async function revertToSaved() {
  if (!activeFile || !currentRoot) return;
  try {
    const res = await window.ipcCall("read-file", {
      root: currentRoot,
      path: activeFile,
    });
    if (res.ok) {
      codeInput.value = res.data;
      setDirty(false);
    }
  } catch {}
}

async function saveCurrentFile() {
  if (!activeFile || !currentRoot || !isDirty) return;
  const originalText = "💾 Сохранить";
  saveBtn.disabled = true;
  saveBtn.textContent = "⏳ Сохранение…";
  try {
    const res = await window.ipcCall("save-file", {
      root: currentRoot,
      path: activeFile,
      content: codeInput.value,
    });
    if (!res.ok) {
      alert("Ошибка сохранения: " + res.data);
      saveBtn.textContent = originalText;
      saveBtn.disabled = false;
      return;
    }
    setDirty(false);
    saveBtn.textContent = "✓ Сохранено";
    saveBtn.disabled = false;
    setTimeout(() => {
      saveBtn.textContent = originalText;
      saveBtn.disabled = !isDirty;
    }, 1200);
  } catch (e) {
    alert("Ошибка сохранения: " + (e.message || e));
    saveBtn.textContent = originalText;
    saveBtn.disabled = false;
  }
}

function formatBackupTime(timestamp) {
  // "2026-12-09T14-32-15" → "2026-12-09 14:32:15"
  return timestamp.replace("T", " ").replace(/-(\d{2})-(\d{2})$/, ":$1:$2");
}

// ============ История проекта ============
function openProjectHistory() {
  if (!currentRoot) return;
  projectHistoryModal.classList.add("open");
  loadProjectSnapshots();
}

function closeProjectHistory() {
  projectHistoryModal.classList.remove("open");
  selectedSnapshotTimestamp = null;
  selectedSnapshotPath = null;
  phSnapshotsEl.innerHTML = "";
  phDiffContent.innerHTML =
    '<div class="history-empty">Выберите снимок и файл в левой панели</div>';
  phDiffTitle.textContent = "Выберите файл слева";
  phRestoreBtn.disabled = true;
  phFilterInput.value = "";
}

async function loadProjectSnapshots() {
  phSnapshotsEl.innerHTML = '<div class="history-empty">Загрузка…</div>';
  phDiffContent.innerHTML =
    '<div class="history-empty">Выберите снимок и файл в левой панели</div>';
  phDiffTitle.textContent = "Выберите файл слева";
  phRestoreBtn.disabled = true;
  selectedSnapshotTimestamp = null;
  selectedSnapshotPath = null;
  expandedSnapshots.clear();

  const res = await window.ipcCall("list-all-backups", { root: currentRoot });
  if (!res.ok) {
    phSnapshotsEl.innerHTML = `<div class="history-empty history-error">Ошибка: ${escapeHtml(String(res.data))}</div>`;
    return;
  }

  projectSnapshots = res.data || [];
  if (!projectSnapshots.length) {
    phSnapshotsEl.innerHTML =
      '<div class="history-empty">Снимков пока нет.<br><br><small>Снимки создаются:<br>• при изменениях через агента (apply_patch / write_file)<br>• при восстановлении файлов из истории</small></div>';
    return;
  }

  // Разворачиваем самый свежий снимок
  if (projectSnapshots.length) {
    expandedSnapshots.add(projectSnapshots[0].timestamp);
  }

  renderProjectSnapshots();
}

function renderProjectSnapshots() {
  const q = phFilterInput.value.trim().toLowerCase();
  phSnapshotsEl.innerHTML = "";

  for (const snap of projectSnapshots) {
    const files = q
      ? snap.files.filter((f) => f.path.toLowerCase().includes(q))
      : snap.files;
    if (!files.length) continue;

    const wrap = document.createElement("div");
    wrap.className = "ph-snapshot";
    if (expandedSnapshots.has(snap.timestamp)) wrap.classList.add("expanded");

    const header = document.createElement("div");
    header.className = "ph-snapshot-header";
    const twisty = document.createElement("span");
    twisty.className = "twisty";
    twisty.textContent = expandedSnapshots.has(snap.timestamp) ? "▼" : "▶";
    const time = document.createElement("span");
    time.className = "ph-time";
    time.textContent = formatBackupTime(snap.timestamp);
    const count = document.createElement("span");
    count.className = "ph-count";
    count.textContent = `(${files.length})`;
    header.appendChild(twisty);
    header.appendChild(time);
    header.appendChild(count);
    header.onclick = () => {
      if (expandedSnapshots.has(snap.timestamp))
        expandedSnapshots.delete(snap.timestamp);
      else expandedSnapshots.add(snap.timestamp);
      renderProjectSnapshots();
    };
    wrap.appendChild(header);

    const filesWrap = document.createElement("div");
    filesWrap.className = "ph-snapshot-files";
    for (const f of files) {
      const item = document.createElement("div");
      item.className = "ph-file";
      item.dataset.timestamp = snap.timestamp;
      item.dataset.path = f.path;
      if (
        f.path === selectedSnapshotPath &&
        snap.timestamp === selectedSnapshotTimestamp
      ) {
        item.classList.add("selected");
      }
      const pathSpan = document.createElement("span");
      pathSpan.className = "ph-file-path";
      pathSpan.textContent = f.path;
      pathSpan.title = f.path;
      item.appendChild(pathSpan);
      const sizeSpan = document.createElement("span");
      sizeSpan.className = "ph-file-size";
      sizeSpan.textContent = `${(f.size / 1024).toFixed(1)} KB`;
      item.appendChild(sizeSpan);
      item.onclick = (e) => {
        e.stopPropagation();
        selectSnapshotFile(snap.timestamp, f.path, item);
      };
      filesWrap.appendChild(item);
    }
    wrap.appendChild(filesWrap);
    phSnapshotsEl.appendChild(wrap);
  }

  if (!phSnapshotsEl.children.length) {
    phSnapshotsEl.innerHTML = q
      ? '<div class="history-empty">Нет файлов, содержащих указанную подстроку.</div>'
      : '<div class="history-empty">Снимков нет.</div>';
  }
}

function filterProjectHistory() {
  const q = phFilterInput.value.trim();
  if (q) {
    for (const snap of projectSnapshots) expandedSnapshots.add(snap.timestamp);
  }
  renderProjectSnapshots();
}

async function selectSnapshotFile(timestamp, path, itemEl) {
  document
    .querySelectorAll("#phSnapshots .ph-file")
    .forEach((el) => el.classList.remove("selected"));
  if (itemEl) itemEl.classList.add("selected");
  selectedSnapshotTimestamp = timestamp;
  selectedSnapshotPath = path;

  phDiffTitle.textContent = `${path} · ${formatBackupTime(timestamp)}`;
  phDiffContent.innerHTML = '<div class="history-empty">Загрузка…</div>';
  phRestoreBtn.disabled = true;

  // Параллельно читаем старую версию (из бэкапа) и текущий файл
  const backupRes = await window.ipcCall("read-backup", {
    root: currentRoot,
    path,
    timestamp,
  });
  let currentRes;
  try {
    currentRes = await window.ipcCall("read-file", {
      root: currentRoot,
      path,
    });
  } catch {
    currentRes = { ok: false, data: null };
  }

  if (!backupRes.ok) {
    phDiffContent.innerHTML = `<div class="history-empty history-error">Ошибка чтения версии: ${escapeHtml(String(backupRes.data))}</div>`;
    return;
  }

  const oldText = String(backupRes.data);
  const currentExists = currentRes.ok;
  const newText = currentExists ? String(currentRes.data) : "";

  if (!currentExists) {
    phDiffContent.innerHTML = "";
    const note = document.createElement("div");
    note.className = "diff-note";
    note.textContent =
      "Не удалось прочитать текущую версию файла (возможно, он удалён). Ниже — содержимое сохранённой версии.";
    phDiffContent.appendChild(note);
    const pre = document.createElement("pre");
    pre.className = "diff-fallback-old";
    pre.textContent = oldText;
    phDiffContent.appendChild(pre);
    phRestoreBtn.disabled = false;
    return;
  }

  renderDiff(phDiffContent, oldText, newText);
  phRestoreBtn.disabled = false;
}

function computeDiff(oldText, newText) {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const m = oldLines.length;
  const n = newLines.length;

  if (m > MAX_DIFF_LINES || n > MAX_DIFF_LINES) {
    return { tooLarge: true, oldLines, newLines };
  }

  // LCS-таблица (Uint32Array для экономии памяти)
  const dp = new Array(m + 1);
  for (let i = 0; i <= m; i++) dp[i] = new Uint32Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Восстанавливаем diff обратным ходом
  const result = [];
  let i = m,
    j = n;
  while (i > 0 && j > 0) {
    if (oldLines[i - 1] === newLines[j - 1]) {
      result.push({
        type: "same",
        text: oldLines[i - 1],
        oldLine: i,
        newLine: j,
      });
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      result.push({ type: "del", text: oldLines[i - 1], oldLine: i });
      i--;
    } else {
      result.push({ type: "add", text: newLines[j - 1], newLine: j });
      j--;
    }
  }
  while (i > 0) {
    result.push({ type: "del", text: oldLines[i - 1], oldLine: i });
    i--;
  }
  while (j > 0) {
    result.push({ type: "add", text: newLines[j - 1], newLine: j });
    j--;
  }
  result.reverse();

  return { tooLarge: false, lines: result };
}

function renderDiff(container, oldText, newText) {
  container.innerHTML = "";
  const diff = computeDiff(oldText, newText);

  if (diff.tooLarge) {
    const note = document.createElement("div");
    note.className = "diff-note";
    note.textContent = `Файл слишком большой для построчного diff (>${MAX_DIFF_LINES} строк). Показано «было» и «стало» целиком.`;
    container.appendChild(note);
    const oldPre = document.createElement("pre");
    oldPre.className = "diff-fallback-old";
    oldPre.textContent = oldText;
    container.appendChild(oldPre);
    const newPre = document.createElement("pre");
    newPre.className = "diff-fallback-new";
    newPre.textContent = newText;
    container.appendChild(newPre);
    return;
  }

  if (!diff.lines.length) {
    container.innerHTML = '<div class="diff-empty">Файлы пусты</div>';
    return;
  }

  const hasChanges = diff.lines.some((l) => l.type !== "same");
  if (!hasChanges) {
    container.innerHTML =
      '<div class="diff-empty">Изменений нет — текущий файл совпадает с этой версией.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const line of diff.lines) {
    const row = document.createElement("div");
    row.className = "diff-line diff-" + line.type;

    const oldNum = document.createElement("span");
    oldNum.className = "diff-num";
    oldNum.textContent = line.type === "add" ? "" : line.oldLine || "";

    const newNum = document.createElement("span");
    newNum.className = "diff-num";
    newNum.textContent = line.type === "del" ? "" : line.newLine || "";

    const prefix = document.createElement("span");
    prefix.className = "diff-prefix";
    prefix.textContent =
      line.type === "add" ? "+" : line.type === "del" ? "-" : " ";

    const text = document.createElement("span");
    text.className = "diff-text";
    text.textContent = line.text;

    row.appendChild(oldNum);
    row.appendChild(newNum);
    row.appendChild(prefix);
    row.appendChild(text);
    frag.appendChild(row);
  }
  container.appendChild(frag);
}

async function restoreSelectedFileFromSnapshot() {
  if (!selectedSnapshotTimestamp || !selectedSnapshotPath || !currentRoot)
    return;

  const isActiveDirty = selectedSnapshotPath === activeFile && isDirty;
  if (isActiveDirty) {
    if (
      !confirm(
        `В файле ${activeFile} есть несохранённые изменения.\n\nВосстановление заменит их. Продолжить?`,
      )
    )
      return;
  }

  const ok = confirm(
    `Восстановить файл ${selectedSnapshotPath} из версии ${formatBackupTime(selectedSnapshotTimestamp)}?\n\n` +
      `Текущее состояние будет сохранено в .ai-backups/ на случай откатa.`,
  );
  if (!ok) return;

  const originalText = "↺ Восстановить файл";
  phRestoreBtn.disabled = true;
  phRestoreBtn.textContent = "⏳…";

  const res = await window.ipcCall("restore-backup", {
    root: currentRoot,
    path: selectedSnapshotPath,
    timestamp: selectedSnapshotTimestamp,
  });

  phRestoreBtn.textContent = originalText;
  phRestoreBtn.disabled = false;

  if (!res.ok) {
    alert("Ошибка восстановления: " + res.data);
    return;
  }

  // Если открыт этот же файл в редакторе — перечитываем
  if (selectedSnapshotPath === activeFile) {
    try {
      const readRes = await window.ipcCall("read-file", {
        root: currentRoot,
        path: activeFile,
      });
      if (readRes.ok) {
        codeInput.value = readRes.data;
        isDirty = false;
        if (getExt(activeFile) === ".smali") {
          currentStructure = parseSmaliStructure(readRes.data);
        }
        updateContextUI();
        if (viewMode === "view") renderCodeView();
      }
    } catch {}
  }

  // Сохраняем выбор и перечитываем список — появился новый снимок
  const keepTs = selectedSnapshotTimestamp;
  const keepPath = selectedSnapshotPath;
  await loadProjectSnapshots();
  selectedSnapshotTimestamp = keepTs;
  selectedSnapshotPath = keepPath;
  renderProjectSnapshots();

  // Перечитываем diff — теперь текущий файл совпадает с бэкапом
  const stillExists = projectSnapshots.some(
    (s) =>
      s.timestamp === selectedSnapshotTimestamp &&
      s.files.some((f) => f.path === selectedSnapshotPath),
  );
  if (stillExists) {
    const itemEl = document.querySelector(
      `#phSnapshots .ph-file[data-timestamp="${selectedSnapshotTimestamp}"][data-path="${selectedSnapshotPath}"]`,
    );
    await selectSnapshotFile(
      selectedSnapshotTimestamp,
      selectedSnapshotPath,
      itemEl,
    );
  }
}

// ============ Просмотр и редактор ============
function setViewMode(mode) {
  viewMode = mode;
  if (mode === "view") {
    codeInput.style.display = "none";
    codeView.style.display = "";
    renderCodeView();
    editModeBtn.classList.remove("active");
    viewModeBtn.classList.add("active");
  } else {
    codeView.style.display = "none";
    codeInput.style.display = "";
    editModeBtn.classList.add("active");
    viewModeBtn.classList.remove("active");
  }
}

function renderCodeView() {
  const content = codeInput.value;
  const lines = content.split("\n");
  const limited =
    lines.length > 5000
      ? lines.slice(0, 5000).join("\n") + "\n\n... (показаны первые 5000 строк)"
      : content;
  const lang = langFor(activeFile) || "plaintext";
  try {
    let result;
    if (lang !== "plaintext" && hljs.getLanguage(lang))
      result = hljs.highlight(limited, { language: lang }).value;
    else result = hljs.highlightAuto(limited).value;
    codeViewCode.className = "hljs language-" + lang;
    codeViewCode.innerHTML = result;
  } catch (e) {
    codeViewCode.className = "hljs";
    codeViewCode.textContent = limited;
  }
}

function parseSmaliStructure(content) {
  const lines = content.split("\n");
  const result = {
    class: null,
    superClass: null,
    implements: [],
    fields: [],
    methods: [],
  };
  let currentMethod = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t.startsWith(".class")) {
      const m = t.match(/L[^;\s]+;/);
      if (m) result.class = m[0];
    } else if (t.startsWith(".super")) {
      const m = t.match(/L[^;\s]+;/);
      if (m) result.superClass = m[0];
    } else if (t.startsWith(".implements")) {
      const m = t.match(/L[^;\s]+;/);
      if (m) result.implements.push(m[0]);
    } else if (t.startsWith(".field")) {
      const m = t.match(/\.field[^(]*?([a-zA-Z_][a-zA-Z0-9_$]*):/);
      const typeMatch = t.match(/:\s*(\S+)/);
      const accessMatch = t.match(/\.field\s+([^\s]+(?:\s+[^\s]+)*)\s/);
      if (m)
        result.fields.push({
          name: m[1],
          type: typeMatch ? typeMatch[1] : "",
          access: accessMatch ? accessMatch[1] : "",
          line: i + 1,
        });
    } else if (t.startsWith(".method")) {
      const m = t.match(
        /\.method\s+(?:[a-zA-Z]+\s+)*([^\s(]+)(\([^)]*\)[^\s]*)/,
      );
      currentMethod = {
        name: m ? m[1] : t.replace(".method", "").trim(),
        signature: m ? m[2] : "",
        startLine: i + 1,
        endLine: i + 1,
      };
    } else if (t.startsWith(".end method") && currentMethod) {
      currentMethod.endLine = i + 1;
      result.methods.push(currentMethod);
      currentMethod = null;
    }
  }
  if (currentMethod) {
    currentMethod.endLine = lines.length;
    result.methods.push(currentMethod);
  }
  return result;
}

function openStructure() {
  if (!currentStructure) return;
  structureBody.innerHTML = "";
  if (
    currentStructure.class ||
    currentStructure.superClass ||
    currentStructure.implements.length
  ) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = "<h4>Класс</h4>";
    if (currentStructure.class) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.textContent = currentStructure.class;
      sec.appendChild(d);
    }
    if (currentStructure.superClass) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.style.color = "#888";
      d.textContent = "extends " + currentStructure.superClass;
      sec.appendChild(d);
    }
    for (const imp of currentStructure.implements) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.style.color = "#888";
      d.textContent = "implements " + imp;
      sec.appendChild(d);
    }
    structureBody.appendChild(sec);
  }
  if (currentStructure.fields.length) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = `<h4>Поля (${currentStructure.fields.length})</h4>`;
    for (const f of currentStructure.fields) {
      const item = document.createElement("div");
      item.className = "struct-item";
      item.innerHTML = `<span class="line-num">${f.line}</span>${f.name} : ${f.type}`;
      item.title = `${f.access} ${f.name}:${f.type}`;
      item.onclick = () => {
        scrollToLine(f.line);
        closeStructure();
      };
      sec.appendChild(item);
    }
    structureBody.appendChild(sec);
  }
  if (currentStructure.methods.length) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = `<h4>Методы (${currentStructure.methods.length})</h4>`;
    for (const m of currentStructure.methods) {
      const item = document.createElement("div");
      item.className = "struct-item";
      item.innerHTML = `<span class="line-num">${m.startLine}</span>${m.name}${m.signature}`;
      item.title = `${m.name}${m.signature} — строки ${m.startLine}–${m.endLine}`;
      item.onclick = () => {
        scrollToLine(m.startLine);
        closeStructure();
      };
      sec.appendChild(item);
    }
    structureBody.appendChild(sec);
  }
  if (!structureBody.children.length)
    structureBody.innerHTML =
      '<div style="color:#888">Не удалось извлечь структуру</div>';
  structureTitle.textContent =
    "Структура: " + (activeFile.split("/").pop() || "");
  structureModal.classList.add("open");
}

function closeStructure() {
  structureModal.classList.remove("open");
}

function scrollToLine(lineNum) {
  const lines = codeInput.value.split("\n");
  if (lineNum < 1 || lineNum > lines.length) return;
  let pos = 0;
  for (let i = 0; i < lineNum - 1; i++) pos += lines[i].length + 1;
  if (viewMode === "edit") {
    codeInput.focus();
    codeInput.setSelectionRange(pos, pos + lines[lineNum - 1].length);
    const ratio = (lineNum - 1) / Math.max(1, lines.length);
    codeInput.scrollTop = Math.max(
      0,
      codeInput.scrollHeight * ratio - codeInput.clientHeight / 2,
    );
  } else {
    const ratio = (lineNum - 1) / Math.max(1, lines.length);
    codeView.scrollTop = Math.max(
      0,
      codeView.scrollHeight * ratio - codeView.clientHeight / 2,
    );
  }
}

// ============ Чат ============
function renderWithCodeBlocks(text) {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const l = lang.toLowerCase();
    if (l && hljs.getLanguage(l)) {
      try {
        const highlighted = hljs.highlight(code, { language: l }).value;
        return `<pre><code class="hljs language-${l}">${highlighted}</code></pre>`;
      } catch {}
    }
    const cls = lang ? `language-${lang}` : "";
    return `<pre><code class="${cls}">${code}</code></pre>`;
  });
}

function addMessage(role, content, opts = {}) {
  const msg = { role, content, timestamp: Date.now(), ...opts };
  chatHistory.push(msg);
  renderChat();
  saveState();
  return msg;
}

function renderChat() {
  chatMessagesEl.innerHTML = "";
  if (!chatHistory.length) {
    chatMessagesEl.innerHTML =
      '<div class="chat-empty">Начните диалог: задайте вопрос или опишите задачу.<br>Для операций с файлами включите 🤖 Агент. 🧠 Размышление включит пошаговое рассуждение перед ответом.</div>';
    return;
  }
  for (const msg of chatHistory) {
    if (msg.kind === "agent-action")
      chatMessagesEl.appendChild(renderAgentCard(msg));
    else chatMessagesEl.appendChild(renderMessage(msg));
  }
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function renderMessage(msg) {
  const el = document.createElement("div");
  el.className = "chat-message " + (msg.isError ? "error" : msg.role);
  if (msg.isPending) el.classList.add("pending");

  const meta = document.createElement("div");
  meta.className = "meta";
  const who = msg.role === "user" ? "Вы" : "AI";
  const time = new Date(msg.timestamp).toLocaleTimeString();
  const extras = [];
  if (msg.filesUsed && msg.filesUsed.length)
    extras.push(msg.filesUsed.length + " файлов");
  if (msg.provider) extras.push(msg.provider);
  if (msg.reasoning) extras.push("🧠");
  const suffix = extras.length ? " · " + extras.join(" · ") : "";
  meta.textContent = `${who} · ${time}${suffix}`;
  el.appendChild(meta);

  if (msg.reasoning) {
    const details = document.createElement("details");
    details.className = "thinking-block";
    const summary = document.createElement("summary");
    summary.textContent = "💭 Размышления";
    details.appendChild(summary);
    const thinkContent = document.createElement("div");
    thinkContent.className = "thinking-content";
    thinkContent.textContent = msg.reasoning;
    details.appendChild(thinkContent);
    el.appendChild(details);
  }

  const body = document.createElement("div");
  body.className = "content";
  if (msg.role === "user" || msg.isError) {
    body.textContent = msg.content;
  } else {
    body.innerHTML = renderWithCodeBlocks(msg.content);
    body.querySelectorAll("pre code").forEach((block) => {
      if (window.hljs && !block.classList.contains("hljs")) {
        try {
          hljs.highlightElement(block);
        } catch {}
      }
    });
  }
  el.appendChild(body);

  if (msg.filesUsed && msg.filesUsed.length) {
    const fu = document.createElement("div");
    fu.className = "files-used";
    fu.textContent = "Использованы: " + msg.filesUsed.join(", ");
    el.appendChild(fu);
  }
  return el;
}

function truncatePatchText(text, max = PATCH_PREVIEW_CHARS) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n... (показано ${max} из ${s.length} символов)`;
}

function renderPatchPreview(patches) {
  const wrap = document.createElement("div");
  wrap.className = "patch-preview";
  const MAX_SHOWN = 5;
  const list = patches.slice(0, MAX_SHOWN);
  for (let i = 0; i < list.length; i++) {
    const p = list[i] || {};
    const search = String(p.search ?? "");
    const replace = String(p.replace ?? "");

    const block = document.createElement("div");
    block.className = "patch-pair";

    const header = document.createElement("div");
    header.className = "patch-pair-header";
    header.textContent = `Патч #${i + 1}`;
    block.appendChild(header);

    const s = document.createElement("pre");
    s.className = "patch-search";
    s.textContent = "- " + truncatePatchText(search);
    block.appendChild(s);

    const r = document.createElement("pre");
    r.className = "patch-replace";
    r.textContent = "+ " + truncatePatchText(replace);
    block.appendChild(r);

    wrap.appendChild(block);
  }
  if (patches.length > MAX_SHOWN) {
    const more = document.createElement("div");
    more.className = "patch-more";
    more.textContent = `… и ещё ${patches.length - MAX_SHOWN} патч(ей)`;
    wrap.appendChild(more);
  }
  return wrap;
}

function renderAgentCard(msg) {
  const el = document.createElement("div");
  el.className = "agent-card" + (msg.status === "done" ? " executed" : "");

  const header = document.createElement("div");
  header.className = "agent-card-header";
  if (msg.status === "done") header.textContent = "✓ Действие выполнено";
  else if (msg.status === "denied") header.textContent = "✕ Действие отклонено";
  else header.textContent = "🔧 AI хочет выполнить действие";
  el.appendChild(header);

  const body = document.createElement("div");
  body.className = "agent-card-body";
  const name = document.createElement("div");
  name.innerHTML = `<span class="action-name">${escapeHtml(msg.toolAction.action)}</span>`;
  body.appendChild(name);
  if (msg.toolAction.path) {
    const t = document.createElement("div");
    t.className = "action-target";
    t.textContent = msg.toolAction.path;
    body.appendChild(t);
  }
  if (msg.toolAction.pattern) {
    const t = document.createElement("div");
    t.className = "action-target";
    t.textContent = "pattern: " + msg.toolAction.pattern;
    body.appendChild(t);
  }
  if (
    msg.toolAction.action === "apply_patch" &&
    Array.isArray(msg.toolAction.patches)
  ) {
    body.appendChild(renderPatchPreview(msg.toolAction.patches));
  }
  if (msg.toolAction.action === "write_file" && msg.toolAction.content) {
    const pre = document.createElement("pre");
    const c = msg.toolAction.content;
    pre.textContent =
      c.length > 1500
        ? c.slice(0, 1500) + `\n... (показано 1500 из ${c.length} символов)`
        : c;
    body.appendChild(pre);
  }
  el.appendChild(body);

  if (msg.status === "pending") {
    const actions = document.createElement("div");
    actions.className = "agent-card-actions";
    const allow = document.createElement("button");
    allow.className = "allow";
    allow.textContent = "✓ Разрешить";
    const deny = document.createElement("button");
    deny.className = "deny";
    deny.textContent = "✕ Отклонить";
    allow.onclick = () => {
      allow.disabled = true;
      deny.disabled = true;
      msg.resolve && msg.resolve(true);
    };
    deny.onclick = () => {
      allow.disabled = true;
      deny.disabled = true;
      msg.resolve && msg.resolve(false);
    };
    actions.appendChild(allow);
    actions.appendChild(deny);
    el.appendChild(actions);
  } else if (msg.status === "done" && msg.resultText) {
    const st = document.createElement("div");
    st.className = "agent-card-status";
    st.textContent = msg.resultText;
    el.appendChild(st);
  } else if (msg.status === "denied") {
    const st = document.createElement("div");
    st.className = "agent-card-status";
    st.textContent = "Действие отклонено пользователем.";
    el.appendChild(st);
  }
  return el;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function clearChat() {
  if (agentRunning) {
    alert("Дождитесь завершения агента или отмените.");
    return;
  }
  if (!chatHistory.length) return;
  if (!confirm("Очистить историю чата?")) return;
  chatHistory.length = 0;
  renderChat();
  saveState();
}

function setBusy(isBusy) {
  busy = isBusy;
  sendBtn.disabled = isBusy;
  chatInputEl.disabled = isBusy;
  modelSelectEl.disabled = isBusy;
  agentModeEl.disabled = isBusy;
  thinkModeEl.disabled = isBusy;
  quickBtn.disabled = isBusy;
  fullBtn.disabled = isBusy;
  cancelBtn.style.display = isBusy ? "" : "none";
  if (!isBusy) cancelBtn.disabled = false;
}

function resizeChatInput() {
  chatInputEl.style.height = "auto";
  chatInputEl.style.height =
    Math.min(chatInputEl.scrollHeight, CHAT_INPUT_MAX_HEIGHT) + "px";
}

async function cancelAnalysis() {
  if (!busy) return;
  projectProgressEl.textContent = "Отмена…";
  cancelBtn.disabled = true;
  try {
    await window.ipcCall("cancel-analysis");
  } catch {}
}

async function sendMessage() {
  if (busy) return;
  const text = chatInputEl.value.trim();
  if (!text) return;
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();

  if (agentModeEl.checked) {
    if (!currentRoot) {
      addMessage(
        "assistant",
        "Сначала откройте проект (📁 Открыть проект в левой панели).",
        { isError: true },
      );
      return;
    }
    await runAgent(text, preferredProvider);
    return;
  }

  addMessage("user", text);
  chatInputEl.value = "";
  resizeChatInput();

  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  projectProgressEl.textContent = thinking ? "Размышляю…" : "";

  let res, action;
  if (activeFile) {
    action = "ask-ai";
    res = await window.ipcCall(action, {
      prompt: text,
      code: codeInput.value || "",
      filePath: activeFile,
      preferredProvider,
      thinking,
    });
  } else if (currentRoot) {
    action = "analyze-project";
    projectProgressEl.textContent = thinking
      ? "Анализ проекта (с размышлением)…"
      : "Анализ проекта…";
    res = await window.ipcCall(action, {
      root: currentRoot,
      prompt: text,
      preferredProvider,
      thinking,
    });
  } else {
    action = "ask-ai";
    res = await window.ipcCall(action, {
      prompt: text,
      code: "",
      filePath: "",
      preferredProvider,
      thinking,
    });
  }

  setBusy(false);
  projectProgressEl.textContent = "";

  const idx = chatHistory.indexOf(assistantMsg);
  if (idx >= 0) {
    if (!res.ok) {
      const errMsg = String(res.data);
      const isCancelled = /отменено/i.test(errMsg);
      chatHistory[idx] = {
        role: "assistant",
        content: isCancelled
          ? "Отменено пользователем."
          : "Не удалось получить ответ:\n" + errMsg,
        isError: true,
        timestamp: Date.now(),
      };
    } else if (action === "ask-ai") {
      const { content, reasoning, provider } = res.data;
      chatHistory[idx] = {
        role: "assistant",
        content,
        reasoning,
        provider,
        timestamp: Date.now(),
      };
    } else if (action === "analyze-project") {
      const { answer, reasoning, filesUsed } = res.data;
      usedFiles = new Set(filesUsed || []);
      renderFileList();
      chatHistory[idx] = {
        role: "assistant",
        content: answer,
        reasoning,
        filesUsed: [...usedFiles],
        timestamp: Date.now(),
      };
    }
    renderChat();
    saveState();
  }
  chatInputEl.focus();
}

async function runProjectAnalysis(mode) {
  if (busy) return;
  if (!currentRoot) {
    addMessage(
      "assistant",
      "Сначала откройте проект (📁 Открыть проект в левой панели).",
      { isError: true },
    );
    return;
  }

  const text = chatInputEl.value.trim();
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();

  const defaultPrompts = {
    quick: "Проанализируй проект: найди проблемы, баги и слабые места",
    full: "Проведи полный анализ всех файлов проекта: найди проблемы, баги, проблемы архитектуры",
  };
  const prompt = text || defaultPrompts[mode];

  if (mode === "full") {
    const ok = confirm(
      "Полный анализ обработает каждый файл проекта отдельными запросами к AI (3 параллельно).\nОриентировочно: до 1–2 минут на 200 файлов. Можно отменить.\n\nЗапустить?",
    );
    if (!ok) return;
  }

  if (text) addMessage("user", text);
  else
    addMessage(
      "user",
      "[" +
        (mode === "full" ? "Полный анализ проекта" : "Быстрый анализ проекта") +
        (thinking ? " + 🧠" : "") +
        "]",
    );
  chatInputEl.value = "";
  resizeChatInput();

  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  projectProgressEl.textContent = "";

  const action = mode === "full" ? "analyze-project-full" : "analyze-project";
  const res = await window.ipcCall(action, {
    root: currentRoot,
    prompt,
    preferredProvider,
    thinking,
  });
  setBusy(false);

  const idx = chatHistory.indexOf(assistantMsg);
  if (idx >= 0) {
    if (!res.ok) {
      const errMsg = String(res.data);
      const isCancelled = /отменено/i.test(errMsg);
      chatHistory[idx] = {
        role: "assistant",
        content: isCancelled
          ? "Отменено пользователем."
          : "Не удалось выполнить анализ:\n" + errMsg,
        isError: true,
        timestamp: Date.now(),
      };
    } else {
      const { answer, reasoning, filesUsed, filesProcessed, filesSkipped } =
        res.data;
      usedFiles = new Set(filesUsed || []);
      const parts = [];
      if (filesProcessed) parts.push(`файлов: ${filesProcessed}`);
      if (filesSkipped) parts.push(`пропущено: ${filesSkipped}`);
      parts.push(`использовано: ${usedFiles.size}`);
      projectProgressEl.textContent = `Готово (${parts.join(", ")})`;
      renderFileList();
      chatHistory[idx] = {
        role: "assistant",
        content: answer,
        reasoning,
        filesUsed: [...usedFiles],
        timestamp: Date.now(),
      };
    }
    renderChat();
    saveState();
  }
  chatInputEl.focus();
}

function isWriteAction(toolAction) {
  return (
    toolAction.action === "write_file" || toolAction.action === "apply_patch"
  );
}

async function runAgent(task, preferredProvider) {
  addMessage("user", task);
  chatInputEl.value = "";
  resizeChatInput();
  setBusy(true);
  agentRunning = true;

  const history = [
    {
      role: "user",
      content:
        "Задача: " +
        task +
        (activeFile ? `\n\nОткрытый файл (контекст): ${activeFile}` : ""),
    },
  ];
  let step = 0,
    finished = false;

  while (step < AGENT_MAX_STEPS && !finished) {
    step++;
    projectProgressEl.textContent = `Агент: шаг ${step}/${AGENT_MAX_STEPS}…`;
    const res = await window.ipcCall("agent-step", {
      root: currentRoot,
      history,
      preferredProvider,
    });
    if (!res.ok) {
      addMessage("assistant", "Ошибка агента: " + res.data, {
        isError: true,
      });
      finished = true;
      break;
    }

    const toolAction = res.data.action;
    if (!toolAction || !toolAction.action) {
      addMessage(
        "assistant",
        "Агент вернул некорректный ответ. Попробуйте переформулировать задачу.",
        { isError: true },
      );
      finished = true;
      break;
    }
    if (toolAction.action === "done") {
      addMessage("assistant", toolAction.message || "Готово.");
      finished = true;
      break;
    }
    history.push({
      role: "assistant",
      content: JSON.stringify(toolAction),
    });

    // Проверка на несохранённые изменения в файле, который агент собирается трогать
    if (
      isWriteAction(toolAction) &&
      toolAction.path === activeFile &&
      isDirty
    ) {
      const canProceed = confirm(
        `В файле ${activeFile} есть несохранённые изменения. Агент хочет его изменить.\n\n` +
          `Продолжить? Файл будет сохранён перед изменениями.`,
      );
      if (!canProceed) {
        history.push({
          role: "user",
          content:
            "Пользователь отклонил действие: в целевом файле есть несохранённые изменения, и он отказался их сохранять.",
        });
        continue;
      }
      await saveCurrentFile();
      if (isDirty) {
        history.push({
          role: "user",
          content:
            "Не удалось сохранить файл перед изменениями. Действие отменено.",
        });
        continue;
      }
    }

    const allowed = await showActionCard(toolAction);
    if (!allowed) {
      history.push({
        role: "user",
        content:
          "Пользователь отклонил это действие. Попробуй другой подход или напиши done.",
      });
      continue;
    }

    const execRes = await window.ipcCall("agent-execute", {
      root: currentRoot,
      toolAction,
    });
    let resultText;
    if (execRes.ok) {
      resultText =
        "РЕЗУЛЬТАТ " +
        toolAction.action +
        ":\n" +
        String(execRes.data).slice(0, 4000);
      updateCardStatus(toolAction, "done", String(execRes.data).slice(0, 300));
    } else {
      resultText = "ОШИБКА " + toolAction.action + ": " + execRes.data;
      updateCardStatus(
        toolAction,
        "done",
        "Ошибка: " + String(execRes.data).slice(0, 300),
      );
    }
    history.push({ role: "user", content: resultText });

    if (isWriteAction(toolAction) && toolAction.path) {
      try {
        const readRes = await window.ipcCall("read-file", {
          root: currentRoot,
          path: toolAction.path,
        });
        if (readRes.ok) {
          activeFile = toolAction.path;
          codeInput.value = readRes.data;
          isDirty = false;
          updateContextUI();
        }
      } catch {}
      // Для write_file — обновляем список (мог появиться новый файл)
      if (toolAction.action === "write_file") {
        const listRes = await window.ipcCall("list-files", {
          root: currentRoot,
        });
        if (listRes.ok) {
          currentFiles = listRes.data;
          fileCountEl.textContent = `${currentFiles.length} файлов`;
          renderFileList();
        }
      }
    }
  }

  if (!finished && step >= AGENT_MAX_STEPS) {
    addMessage(
      "assistant",
      `Достигнут лимит шагов агента (${AGENT_MAX_STEPS}).`,
      { isError: true },
    );
  }
  agentRunning = false;
  setBusy(false);
  projectProgressEl.textContent = "";
  chatInputEl.focus();
  saveState();
}

function showActionCard(toolAction) {
  return new Promise((resolve) => {
    const msg = {
      kind: "agent-action",
      toolAction,
      status: "pending",
      resolve,
      timestamp: Date.now(),
    };
    chatHistory.push(msg);
    renderChat();
  });
}

function updateCardStatus(toolAction, status, resultText) {
  for (const m of chatHistory) {
    if (m.kind === "agent-action" && m.toolAction === toolAction) {
      m.status = status;
      m.resultText = resultText;
      break;
    }
  }
  renderChat();
  saveState();
}

// ============ Слушатели ============
chatInputEl.addEventListener("input", resizeChatInput);
chatInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    sendMessage();
  } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    sendMessage();
  }
});

agentModeEl.addEventListener("change", () => {
  agentToggleLabel.classList.toggle("active", agentModeEl.checked);
  if (agentModeEl.checked) {
    chatInputEl.placeholder =
      'Опишите задачу для агента (например: "добавь функцию логирования в src/utils.js")…';
    projectProgressEl.textContent =
      "🤖 Режим агента: каждое действие требует подтверждения";
  } else {
    chatInputEl.placeholder =
      "Задайте вопрос, опишите задачу или попросите проанализировать… (Enter — отправить, Shift+Enter — новая строка)";
    projectProgressEl.textContent = "";
  }
  saveState();
});

thinkModeEl.addEventListener("change", () => {
  thinkToggleLabel.classList.toggle("active", thinkModeEl.checked);
  if (thinkModeEl.checked)
    projectProgressEl.textContent =
      "🧠 Размышление включено: ответы будут содержать блок рассуждений";
  else if (!agentModeEl.checked) projectProgressEl.textContent = "";
  saveState();
});

modelSelectEl.addEventListener("change", saveState);

codeInput.addEventListener("input", () => {
  if (!isDirty) setDirty(true);
  if (getExt(activeFile) === ".smali")
    currentStructure = parseSmaliStructure(codeInput.value);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (projectHistoryModal.classList.contains("open")) closeProjectHistory();
    else if (structureModal.classList.contains("open")) closeStructure();
    else if (editorModal.classList.contains("open")) closeEditorModal();
    return;
  }
  const isCtrlS = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
  if (
    isCtrlS &&
    editorModal.classList.contains("open") &&
    activeFile &&
    !e.shiftKey &&
    !e.altKey
  ) {
    e.preventDefault();
    if (isDirty) saveCurrentFile();
  }
});

window.addEventListener("beforeunload", saveState);

async function refreshProvidersStatus() {
  try {
    const res = await window.ipcCall("providers-status");
    if (!res.ok) return;
    for (const p of res.data) {
      const opt = [...modelSelectEl.options].find((o) => o.value === p.id);
      if (!opt) continue;
      const baseName = opt.textContent.split(" (")[0];
      if (p.available) opt.textContent = baseName;
      else {
        const left = Math.ceil(p.cooldownLeftMs / 1000);
        opt.textContent = `${baseName} (⏸ ${left}с)`;
      }
    }
  } catch {}
}
setInterval(refreshProvidersStatus, 5000);
setTimeout(refreshProvidersStatus, 1000);

// Инициализация UI
renderChat();
updateContextUI();
setupSidebarResizer();

// Восстановление состояния
(async () => {
  try {
    await restoreSession();
  } catch (e) {
    console.warn("Не удалось восстановить сессию:", e);
  }
})();
