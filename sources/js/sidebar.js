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

// ═══ Git-статус файлов для подсветки в дереве ═══
// Плагин git выставляет эти хуки (window.updateGitTreeModified /
// window.clearGitTreeModified); sidebar.js только рендерит классы и
// следит, чтобы renderFileList не терял их при перерисовке (фильтр,
// открытие/закрытие папок, F5).

let _gitModifiedPaths = null; // Set<string> | null
let _gitDirtyPaths = null; // Set<string> | null (папки с изменёнными файлами внутри)

// Живой гейт: подсветка рендерится ТОЛЬКО если плагин git включён.
// Это защита от гонки: асинхронные хуки плагина могут завершиться позже
// выключения и попытаться вернуть классы — рендер их просто проигнорирует.
function _gitColoringAllowed() {
  try {
    const d = window.AICH?.plugins?.getDisabledSet?.();
    return !(d && d.has("git"));
  } catch {
    return false;
  }
}

function _gitIsModified(path) {
  return !!(path && _gitColoringAllowed() && _gitModifiedPaths && _gitModifiedPaths.has(path));
}

function _gitFolderIsDirty(path) {
  return !!(_gitColoringAllowed() && _gitDirtyPaths && _gitDirtyPaths.has(path));
}

function _gitMarkModified(paths) {
  const set = new Set(Array.isArray(paths) ? paths : []);
  if (!set.size) {
    _gitClearModified();
    return;
  }
  _gitModifiedPaths = set;
  _gitDirtyPaths = new Set();
  for (const p of set) {
    const parts = p.split("/");
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      _gitDirtyPaths.add(acc);
    }
  }
  try {
    scheduleRenderFileList();
  } catch {}
}

function _gitClearModified() {
  _gitModifiedPaths = null;
  _gitDirtyPaths = null;
  try {
    scheduleRenderFileList();
  } catch {}
}

window._gitMarkModified = _gitMarkModified;
window._gitClearModified = _gitClearModified;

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
      li.style.paddingLeft = 6 + depth * 12 + "px";
      li.title = child.path;
      li.dataset.path = child.path;
      const twisty = document.createElement("span");
      twisty.className = "twisty";
      twisty.innerHTML = isExpanded ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';
      li.appendChild(twisty);
      // Иконка папки (плагин file-icons): по имени папки подбирается тип и
      // цвет (node_modules, js, images, fonts, server, styles…).
      const fIcon = window.AICH?.plugins?.getFolderIcon?.(child.name);
      if (fIcon) {
        const folderIcon = document.createElement("span");
        folderIcon.className = "folder-icon";
        folderIcon.innerHTML = fIcon;
        li.appendChild(folderIcon);
      }
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(name);
      // Папки на пути к изменённым файлам (git) — мягкая подсветка.
      if (_gitFolderIsDirty(child.path)) {
        li.classList.add("tree-git-folder");
      }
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
      li.style.paddingLeft = 6 + depth * 6 + "px";
      li.dataset.path = child.path;
      // Файлы верхнего уровня выравниваем по шеврону папок того же уровня,
      // вложенные — по шевронам вложенных папок (спейсер под отступ).
      if (depth > 0) {
        const spacer = document.createElement("span");
        spacer.className = "twisty invisible";
        li.appendChild(spacer);
      }
      const badge = badgeFor(child.path);
      const b = document.createElement("span");
      b.className = "badge " + badge.cls;
      if (badge.icon) {
        b.innerHTML = badge.icon;
        b.classList.add("badge-icon");
      } else {
        b.textContent = badge.label;
      }
      li.appendChild(b);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(name);
      // Учитываем root при поиске вкладки.
      const tab = openTabs.find(
        (t) => t.root === currentRoot && t.path === child.path,
      );
      if (tab && tab.isDirty) {
        const dirtyEl = document.createElement("span");
        dirtyEl.className = "dirty-marker";
        dirtyEl.textContent = "*";
        li.appendChild(dirtyEl);
      }
      // Размер есть не у всех узлов (папки, узлы без size) — без «NaN KB».
      li.title =
        typeof child.size === "number"
          ? `${child.path}\n${(child.size / 1024).toFixed(1)} KB`
          : child.path;
      if (child.path === activeFile) li.classList.add("active");
      if (usedFiles.has(child.path)) li.classList.add("used");
      // Изменённые файлы (git, относительно HEAD) — жёлтая подсветка.
      if (_gitIsModified(child.path)) {
        li.classList.add("tree-git-modified");
        li.title = `${child.path}\nИзменён (git)`;
      }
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
    items.push({ label: '<i class="ti ti-file-text"></i> Новый файл', action: () => promptCreateFile("") });
    items.push({
      label: '<i class="ti ti-folder"></i> Новая папка',
      action: () => promptCreateFolder(""),
    });
    if (hasClipboard) {
      items.push({ sep: true });
      items.push({
        // Имя файла экранируем — уходит в innerHTML пункта меню.
        label: `<i class="ti ti-clipboard"></i> Вставить "${Utils.escapeHtml(basename(clipboardEntry.path))}"`,
        action: () => doPaste(""),
      });
    }
  } else if (target.kind === "folder") {
    items.push({
      label: '<i class="ti ti-file-text"></i> Новый файл',
      action: () => promptCreateFile(target.path),
    });
    items.push({
      label: '<i class="ti ti-folder"></i> Новая папка',
      action: () => promptCreateFolder(target.path),
    });
    items.push({ sep: true });
    items.push({
      label: '<i class="ti ti-pencil"></i> Переименовать',
      action: () => promptRename(target.path, "folder"),
    });
    items.push({
      label: '<i class="ti ti-clipboard"></i> Копировать',
      action: () => doCopy(target.path, "folder"),
    });
    items.push({
      label: '<i class="ti ti-scissors"></i> Вырезать',
      action: () => doCut(target.path, "folder"),
    });
    if (hasClipboard) {
      items.push({
        // Имя файла экранируем — уходит в innerHTML пункта меню.
        label: `<i class="ti ti-clipboard"></i> Вставить "${Utils.escapeHtml(basename(clipboardEntry.path))}"`,
        action: () => doPaste(target.path),
      });
    }
    items.push({ sep: true });
    items.push({
      label: '<i class="ti ti-trash"></i> Удалить',
      action: () => doDelete(target.path, "folder"),
    });
  } else {
    items.push({
      label: '<i class="ti ti-pencil"></i> Переименовать',
      action: () => promptRename(target.path, "file"),
    });
    items.push({
      label: '<i class="ti ti-clipboard"></i> Копировать',
      action: () => doCopy(target.path, "file"),
    });
    items.push({
      label: '<i class="ti ti-scissors"></i> Вырезать',
      action: () => doCut(target.path, "file"),
    });
    items.push({ sep: true });
    items.push({
      label: '<i class="ti ti-trash"></i> Удалить',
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
    btn.innerHTML = it.label;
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

  if (currentRoot) {
    try {
      window.AICH?.plugins?.dispatch?.("onFilesChanged");
    } catch {}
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
  try {
    window.AICH?.plugins?.dispatch?.("onFilesChanged");
  } catch {}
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

const scheduleRenderFileList =
  typeof Utils !== "undefined" && typeof Utils.rafBatch === "function"
    ? Utils.rafBatch(function () {
        renderFileList();
      })
    : function () {
        renderFileList();
      };

window.setupSidebarResizer = setupSidebarResizer;
window.setupAgentResizer = setupAgentResizer;
window.setupIdeSettingsResizer = setupIdeSettingsResizer;
window.setupPanelResizers = setupPanelResizers;
window.setupVerticalResizer = setupVerticalResizer;
window.observePanelCollapse = observePanelCollapse;
