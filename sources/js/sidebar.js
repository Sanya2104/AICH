// sources/js/sidebar.js
// Проводник проекта: дерево файлов, ресайзеры панелей, контекстное меню,
// обновление с диска. Файловые операции — в file-ops.js.

function setupResizer(resizerEl, panelEl, opts = {}) {
  if (!resizerEl || !panelEl) return;
  const minWidth = opts.minWidth || 180;
  const maxWidth = opts.maxWidth || 600;
  const onResizeEnd =
    typeof opts.onResizeEnd === "function" ? opts.onResizeEnd : () => {};
  const afterResize =
    typeof opts.afterResize === "function" ? opts.afterResize : null;

  let dragging = false;
  let startX = 0;
  let startWidth = 0;

  resizerEl.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startWidth = panelEl.offsetWidth;
    document.body.classList.add("resizing");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const delta = e.clientX - startX;
    const maxByWindow = Math.floor(window.innerWidth * 0.6);
    const maxAllowed = Math.min(maxWidth, maxByWindow);
    let newWidth = startWidth + delta;
    newWidth = Math.max(minWidth, Math.min(maxAllowed, newWidth));
    panelEl.style.width = newWidth + "px";
  });

  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove("resizing");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    onResizeEnd(panelEl.offsetWidth);
    if (afterResize) afterResize();
  });
}

function setupSidebarResizer() {
  setupResizer(projectResizerEl, projectSidebarEl, {
    minWidth: 220,
    maxWidth: 600,
    onResizeEnd: (w) => {
      savedSidebarWidth = w;
      saveState();
    },
    afterResize: () => {
      if (typeof window.cm !== "undefined" && window.cm?.instance) {
        setTimeout(() => {
          try {
            window.cm.instance.requestMeasure();
          } catch {}
        }, 60);
      }
    },
  });
}

function setupGitResizer() {
  const resizer = document.getElementById("gitResizer");
  const panel = document.getElementById("gitSidebar");
  if (!resizer || !panel) return;
  setupResizer(resizer, panel, {
    minWidth: 220,
    maxWidth: 500,
    onResizeEnd: (w) => {
      savedGitSidebarWidth = w;
      saveState();
    },
  });
}

function setupAgentResizer() {
  const resizer = document.getElementById("agentResizer");
  const panel = document.getElementById("agentSessions");
  if (!resizer || !panel) return;
  setupResizer(resizer, panel, {
    minWidth: 180,
    maxWidth: 400,
    onResizeEnd: (w) => {
      savedAgentSessionsWidth = w;
      saveState();
    },
  });
}

function setupIdeSettingsResizer() {
  const resizer = document.getElementById("ideSettingsResizer");
  const panel = document.getElementById("ideSettingsSidebar");
  if (!resizer || !panel) return;
  setupResizer(resizer, panel, {
    minWidth: 180,
    maxWidth: 320,
  });
}

function buildTree(files) {
  const root = { children: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      if (!node.children.has(parts[i]))
        node.children.set(parts[i], {
          type: "folder",
          name: parts[i],
          path: acc,
          children: new Map(),
        });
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
  renderNode(tree, 0, fileListEl, autoExpand, ctx, getActiveFile(), isDirty());
}

function renderNode(node, depth, parent, autoExpand, ctx, activeFile, dirty) {
  const children = [...node.children.values()].sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  for (const child of children) {
    ctx.rendered++;
    if (child.type === "folder") {
      const isExpanded = autoExpand || expandedFolders.has(child.path);
      const li = document.createElement("li");
      li.className = "tree-item tree-folder";
      li.style.paddingLeft = 6 + depth * 14 + "px";
      li.title = child.path;
      li.dataset.path = child.path;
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
      if (isExpanded)
        renderNode(
          child,
          depth + 1,
          parent,
          autoExpand,
          ctx,
          activeFile,
          dirty,
        );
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
      const tab = openTabs.find((t) => t.root && t.path === child.path);
      if (tab && tab.isDirty) {
        const dirtyEl = document.createElement("span");
        dirtyEl.className = "dirty-marker";
        dirtyEl.textContent = "*";
        li.appendChild(dirtyEl);
      }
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

async function reloadFiles() {
  if (!currentRoot) return;
  try {
    const res = await window.ipcCall("list-files", { root: currentRoot });
    if (res.ok) {
      currentFiles = res.data;
      if (fileCountEl)
        fileCountEl.textContent = `${currentFiles.length} файлов`;
      renderFileList();
    }
  } catch (e) {
    console.warn("reloadFiles:", e);
  }
}

function hideTreeContextMenu() {
  const menu = document.getElementById("treeContextMenu");
  if (menu) menu.style.display = "none";
}

function onTreeContextMenu(e) {
  e.preventDefault();
  const menu = document.getElementById("treeContextMenu");
  if (!menu) return;

  const item = e.target.closest(".tree-item");
  let target;
  if (!item) {
    target = { kind: "root", path: "" };
  } else {
    const path = item.dataset.path || item.title || "";
    if (!path) return;
    if (item.classList.contains("tree-folder")) {
      target = { kind: "folder", path };
    } else {
      target = { kind: "file", path };
    }
  }

  const items = [];
  const hasClipboard = !!clipboardEntry;

  if (target.kind === "root") {
    items.push({ label: "📄 Новый файл", action: () => promptCreateFile("") });
    items.push({
      label: "📁 Новая папка",
      action: () => promptCreateFolder(""),
    });
    if (hasClipboard) {
      items.push({ sep: true });
      items.push({
        label: `📋 Вставить "${basename(clipboardEntry.path)}"`,
        action: () => doPaste(""),
      });
    }
  } else if (target.kind === "folder") {
    items.push({
      label: "📄 Новый файл",
      action: () => promptCreateFile(target.path),
    });
    items.push({
      label: "📁 Новая папка",
      action: () => promptCreateFolder(target.path),
    });
    items.push({ sep: true });
    items.push({
      label: "✏️ Переименовать",
      action: () => promptRename(target.path, "folder"),
    });
    items.push({
      label: "📋 Копировать",
      action: () => doCopy(target.path, "folder"),
    });
    items.push({
      label: "✂️ Вырезать",
      action: () => doCut(target.path, "folder"),
    });
    if (hasClipboard) {
      items.push({
        label: `📋 Вставить "${basename(clipboardEntry.path)}"`,
        action: () => doPaste(target.path),
      });
    }
    items.push({ sep: true });
    items.push({
      label: "🗑️ Удалить",
      action: () => doDelete(target.path, "folder"),
    });
  } else {
    items.push({
      label: "✏️ Переименовать",
      action: () => promptRename(target.path, "file"),
    });
    items.push({
      label: "📋 Копировать",
      action: () => doCopy(target.path, "file"),
    });
    items.push({
      label: "✂️ Вырезать",
      action: () => doCut(target.path, "file"),
    });
    items.push({ sep: true });
    items.push({
      label: "🗑️ Удалить",
      action: () => doDelete(target.path, "file"),
    });
  }

  menu.innerHTML = "";
  for (const it of items) {
    if (it.sep) {
      const sep = document.createElement("div");
      sep.className = "tree-context-menu-sep";
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.className = "tree-context-menu-item";
    btn.textContent = it.label;
    btn.onclick = () => {
      hideTreeContextMenu();
      it.action();
    };
    menu.appendChild(btn);
  }

  const rect = menu.getBoundingClientRect();
  const menuW = Math.max(rect.width || 200, 200);
  const menuH = Math.max(rect.height || items.length * 28, 80);
  let x = e.clientX;
  let y = e.clientY;
  if (x + menuW > window.innerWidth) x = window.innerWidth - menuW - 4;
  if (y + menuH > window.innerHeight) y = window.innerHeight - menuH - 4;
  menu.style.left = Math.max(0, x) + "px";
  menu.style.top = Math.max(0, y) + "px";
  menu.style.display = "block";
}

async function refreshFromDisk(changedPaths) {
  if (currentRoot) {
    await reloadFiles();
  }

  const affectedTabs = [];
  for (const tab of openTabs) {
    if (tab.isDirty) continue;
    if (tab.kind === "image") continue;
    const isExternal = !tab.root;
    if (isExternal) {
      if (!changedPaths) affectedTabs.push(tab);
      continue;
    }
    let affected = false;
    if (!changedPaths) {
      affected = true;
    } else {
      for (const p of changedPaths) {
        if (!p) continue;
        if (p === tab.path || tab.path.startsWith(p + "/")) {
          affected = true;
          break;
        }
      }
    }
    if (affected) affectedTabs.push(tab);
  }

  for (const tab of affectedTabs) {
    const isExternal = !tab.root;
    try {
      const res = isExternal
        ? await window.ipcCall("read-absolute-file", { path: tab.path })
        : await window.ipcCall("read-file", {
            root: currentRoot,
            path: tab.path,
          });
      if (!res.ok) continue;
      const newContent = res.data;
      if (newContent === tab.content) continue;
      tab.content = newContent;
      if (openTabs[activeTabIndex] === tab) {
        const cursor = isCmActive() ? window.cm.instance.getCursor() : 0;
        setEditorValue(newContent, tab.path);
        if (
          isCmActive() &&
          typeof cursor === "number" &&
          cursor <= newContent.length
        ) {
          window.cm.instance.setCursor(cursor);
        }
      }
      renderTabBar();
      renderFileList();
    } catch {}
  }

  if (currentRoot && typeof refreshGitBadgeOnly === "function") {
    refreshGitBadgeOnly().catch(() => {});
  }
}

async function manualRefreshTree() {
  if (!currentRoot && !openTabs.length) {
    showTreeProgress("Проект не открыт");
    return;
  }
  await refreshFromDisk(null);
  showTreeProgress("Обновлено");
}

let _fileChangeDebounce = null;
window.onFileChanged = function (paths) {
  if (typeof refreshGitBadgeOnly === "function") {
    refreshGitBadgeOnly().catch(() => {});
  }
  if (paths && paths.some((p) => p === "package.json")) {
    if (typeof loadNpmScripts === "function") {
      loadNpmScripts().catch(() => {});
    }
  }
  if (_fileChangeDebounce) clearTimeout(_fileChangeDebounce);
  _fileChangeDebounce = setTimeout(() => {
    _fileChangeDebounce = null;
    refreshFromDisk(Array.isArray(paths) ? paths : null);
  }, 200);
};

if (fileListEl) {
  fileListEl.addEventListener("contextmenu", onTreeContextMenu);
  document.addEventListener("mousedown", (e) => {
    const menu = document.getElementById("treeContextMenu");
    if (menu && menu.style.display === "block" && !menu.contains(e.target)) {
      hideTreeContextMenu();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideTreeContextMenu();
  });
  fileListEl.addEventListener("scroll", hideTreeContextMenu, { passive: true });
  window.addEventListener("blur", hideTreeContextMenu);
}

// ═══ Вертикальные ресайзеры скрывающихся блоков ═══
//
// Все 4 блока (npm-скрипты, git-история, статус ИИ, логи ИИ) расположены
// НИЖЕ своего ресайзера — ресайзер является верхней границей панели.
// Поэтому перетаскивание ресайзера ВВЕРХ должно УВЕЛИЧИВАТЬ высоту панели,
// а ВНИЗ — уменьшать. Соответственно: newHeight = startHeight - delta.

function applyPanelHeight(panelEl, height, collapsed) {
  if (!panelEl) return;
  if (collapsed) {
    panelEl.style.height = "";
    panelEl.style.maxHeight = "";
  } else if (Number.isFinite(height) && height > 0) {
    panelEl.style.height = height + "px";
    panelEl.style.maxHeight = "none";
  } else {
    panelEl.style.height = "";
    panelEl.style.maxHeight = "";
  }
}

function setupVerticalResizer(resizerEl, panelEl, opts = {}) {
  if (!resizerEl || !panelEl) return;
  const minHeight = opts.minHeight || 40;
  const getMaxHeight =
    typeof opts.getMaxHeight === "function"
      ? opts.getMaxHeight
      : function () {
          const parent = panelEl.parentElement;
          const parentH = parent ? parent.clientHeight : window.innerHeight;
          return Math.max(minHeight, parentH - 120);
        };
  const onResizeEnd =
    typeof opts.onResizeEnd === "function" ? opts.onResizeEnd : function () {};

  let dragging = false;
  let startY = 0;
  let startHeight = 0;

  resizerEl.addEventListener("mousedown", function (e) {
    if (e.button !== 0) return;
    if (panelEl.classList.contains("collapsed")) return;
    dragging = true;
    startY = e.clientY;
    startHeight = panelEl.offsetHeight;
    document.body.classList.add("vresizing");
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });

  document.addEventListener("mousemove", function (e) {
    if (!dragging) return;
    const delta = e.clientY - startY;
    // ИНВЕРСИЯ: ресайзер — верхняя граница панели. Тянем вверх (delta<0) —
    // панель растёт. Тянем вниз (delta>0) — панель сжимается.
    let newHeight = startHeight - delta;
    const maxH = getMaxHeight();
    newHeight = Math.max(minHeight, Math.min(maxH, newHeight));
    panelEl.style.height = newHeight + "px";
    panelEl.style.maxHeight = "none";
  });

  document.addEventListener("mouseup", function () {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove("vresizing");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    onResizeEnd(panelEl.offsetHeight);
  });
}

function observePanelCollapse(panelEl, resizerEl, getHeight) {
  if (!panelEl || !resizerEl) return;
  const update = function () {
    const collapsed = panelEl.classList.contains("collapsed");
    resizerEl.style.display = collapsed ? "none" : "";
    applyPanelHeight(panelEl, getHeight ? getHeight() : null, collapsed);
  };
  try {
    const mo = new MutationObserver(update);
    mo.observe(panelEl, { attributes: true, attributeFilter: ["class"] });
  } catch (e) {
    console.warn("MutationObserver:", e);
  }
  update();
}

function setupPanelResizers() {
  const npmSec = document.getElementById("npmScriptsSection");
  const npmRes = document.getElementById("npmScriptsResizer");
  if (npmSec && npmRes) {
    setupVerticalResizer(npmRes, npmSec, {
      minHeight: 40,
      onResizeEnd: function (h) {
        savedNpmScriptsHeight = h;
        saveState();
      },
    });
    observePanelCollapse(npmSec, npmRes, function () {
      return savedNpmScriptsHeight;
    });
  }

  const gitHist = document.getElementById("gitHistorySection");
  const gitRes = document.getElementById("gitHistoryResizer");
  if (gitHist && gitRes) {
    setupVerticalResizer(gitRes, gitHist, {
      minHeight: 40,
      onResizeEnd: function (h) {
        savedGitHistoryHeight = h;
        saveState();
      },
    });
    observePanelCollapse(gitHist, gitRes, function () {
      return savedGitHistoryHeight;
    });
  }

  const stSec = document.getElementById("agentStatusSection");
  const stRes = document.getElementById("agentStatusResizer");
  if (stSec && stRes) {
    setupVerticalResizer(stRes, stSec, {
      minHeight: 40,
      onResizeEnd: function (h) {
        savedAgentStatusHeight = h;
        saveState();
      },
    });
    observePanelCollapse(stSec, stRes, function () {
      return savedAgentStatusHeight;
    });
  }

  const logSec = document.getElementById("agentLogsSection");
  const logRes = document.getElementById("agentLogsResizer");
  if (logSec && logRes) {
    setupVerticalResizer(logRes, logSec, {
      minHeight: 40,
      onResizeEnd: function (h) {
        savedAgentLogsHeight = h;
        saveState();
      },
    });
    observePanelCollapse(logSec, logRes, function () {
      return savedAgentLogsHeight;
    });
  }
}

window.setupSidebarResizer = setupSidebarResizer;
window.setupGitResizer = setupGitResizer;
window.setupAgentResizer = setupAgentResizer;
window.setupIdeSettingsResizer = setupIdeSettingsResizer;
window.setupPanelResizers = setupPanelResizers;
