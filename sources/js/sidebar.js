// sources/js/sidebar.js
// Проводник проекта: дерево файлов, ресайзеры панелей, контекстное меню.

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

let clipboardEntry = null;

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

function showTreeProgress(text, ttlMs = 1800) {
  if (!projectProgressEl) return;
  projectProgressEl.textContent = text;
  setTimeout(() => {
    if (projectProgressEl.textContent === text) {
      projectProgressEl.textContent = "";
    }
  }, ttlMs);
}

function basename(p) {
  if (!p) return "";
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}

function dirname(p) {
  if (!p) return "";
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

function validateNewName(raw, oldName = "") {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s === "." || s === "..") {
    showAlert("Имя не может быть '.' или '..'.");
    return null;
  }
  if (s.includes("/") || s.includes("\\")) {
    showAlert("Имя не должно содержать '/' или '\\'.");
    return null;
  }
  if (oldName && s === oldName) return null;
  return s;
}

async function promptCreateFolder(parentPath) {
  const raw = await showPrompt("Имя новой папки:");
  if (raw === null) return;
  const name = validateNewName(raw);
  if (!name) return;
  const newPath = joinPath(parentPath, name);
  try {
    const res = await window.ipcCall("fs-mkdir", {
      root: currentRoot,
      path: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }
    if (parentPath) expandedFolders.add(parentPath);
    await reloadFiles();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function promptCreateFile(parentPath) {
  const raw = await showPrompt("Имя нового файла:");
  if (raw === null) return;
  const name = validateNewName(raw);
  if (!name) return;
  const newPath = joinPath(parentPath, name);
  try {
    const res = await window.ipcCall("fs-create-file", {
      root: currentRoot,
      path: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }
    if (parentPath) expandedFolders.add(parentPath);
    await reloadFiles();
    if (typeof openFile === "function") await openFile(newPath);
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function promptRename(pathStr, kind) {
  const oldName = basename(pathStr);
  const raw = await showPrompt("Новое имя:", oldName);
  if (raw === null) return;
  const newName = validateNewName(raw, oldName);
  if (!newName) return;
  const newPath = joinPath(dirname(pathStr), newName);
  try {
    const res = await window.ipcCall("fs-rename", {
      root: currentRoot,
      from: pathStr,
      to: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }

    const prefix = pathStr + "/";
    for (const tab of openTabs) {
      if (!tab.root) continue;
      if (tab.path === pathStr) {
        tab.path = newPath;
      } else if (kind === "folder" && tab.path.startsWith(prefix)) {
        tab.path = newPath + tab.path.slice(pathStr.length);
      }
    }

    if (activeTabIndex >= 0) updateEditorTitle();
    renderTabBar();
    if (kind === "folder") {
      const updated = new Set();
      for (const f of expandedFolders) {
        if (f === pathStr) updated.add(newPath);
        else if (f.startsWith(prefix)) {
          updated.add(newPath + f.slice(pathStr.length));
        } else updated.add(f);
      }
      expandedFolders = updated;
    }
    await reloadFiles();
    saveState();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function doDelete(pathStr, kind) {
  const affected = openTabs.filter(
    (t) =>
      t.root &&
      (t.path === pathStr ||
        (kind === "folder" && t.path.startsWith(pathStr + "/"))),
  );
  const dirtyCount = affected.filter((t) => t.isDirty).length;

  let msg = `Удалить ${kind === "folder" ? "папку" : "файл"} "${pathStr}"?`;
  if (dirtyCount > 0) {
    msg += `\n\n⚠️ ${dirtyCount} открытых вкладок с несохранёнными изменениями будут закрыты без сохранения.`;
  }
  const ok = await showConfirm(msg, { type: "error", title: "Удаление" });
  if (!ok) return;

  try {
    const res = await window.ipcCall("fs-delete", {
      root: currentRoot,
      path: pathStr,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }

    let newActive = activeTabIndex;
    let activeWasImage = false;
    for (let i = openTabs.length - 1; i >= 0; i--) {
      const t = openTabs[i];
      if (!t.root) continue;
      const p = t.path;
      if (p === pathStr || (kind === "folder" && p.startsWith(pathStr + "/"))) {
        if (i === newActive) {
          activeWasImage = t.kind === "image";
          newActive = -1;
        } else if (i < newActive) newActive--;
        openTabs.splice(i, 1);
      }
    }
    activeTabIndex = newActive;
    if (activeTabIndex < 0) {
      if (activeWasImage && typeof hideImageViewer === "function") {
        hideImageViewer();
      }
      setEditorValue("", "");
      currentStructure = null;
      if (structureBtn) structureBtn.style.display = "none";
    } else {
      restoreTabState(activeTabIndex);
    }
    renderTabBar();
    updateContextUI();

    if (clipboardEntry) {
      const b = clipboardEntry.path;
      if (b === pathStr || (kind === "folder" && b.startsWith(pathStr + "/"))) {
        clipboardEntry = null;
      }
    }
    if (kind === "folder") {
      const updated = new Set();
      for (const f of expandedFolders) {
        if (f === pathStr || f.startsWith(pathStr + "/")) continue;
        updated.add(f);
      }
      expandedFolders = updated;
    }

    await reloadFiles();
    saveState();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

function doCopy(pathStr, kind) {
  clipboardEntry = { op: "copy", path: pathStr, kind };
  showTreeProgress(`Скопировано: ${basename(pathStr)}`);
}

function doCut(pathStr, kind) {
  clipboardEntry = { op: "cut", path: pathStr, kind };
  showTreeProgress(`Вырезано: ${basename(pathStr)}`);
}

async function doPaste(targetFolderPath) {
  if (!clipboardEntry) return;
  const { op, path: srcPath, kind } = clipboardEntry;
  const name = basename(srcPath);
  const dstPath = joinPath(targetFolderPath, name);

  if (dstPath === srcPath) {
    showAlert("Нельзя вставить туда же с тем же именем.");
    return;
  }
  if (kind === "folder" && dstPath.startsWith(srcPath + "/")) {
    showAlert("Нельзя вставить папку внутрь самой себя.");
    return;
  }

  try {
    if (op === "copy") {
      const res = await window.ipcCall("fs-copy", {
        root: currentRoot,
        from: srcPath,
        to: dstPath,
      });
      if (!res.ok) {
        showAlert("Не удалось: " + res.data);
        return;
      }
      if (targetFolderPath) expandedFolders.add(targetFolderPath);
      await reloadFiles();
      saveState();
    } else {
      const res = await window.ipcCall("fs-rename", {
        root: currentRoot,
        from: srcPath,
        to: dstPath,
      });
      if (!res.ok) {
        showAlert("Не удалось: " + res.data);
        return;
      }
      const prefix = srcPath + "/";
      for (const tab of openTabs) {
        if (!tab.root) continue;
        if (tab.path === srcPath) tab.path = dstPath;
        else if (kind === "folder" && tab.path.startsWith(prefix)) {
          tab.path = dstPath + tab.path.slice(srcPath.length);
        }
      }
      if (activeTabIndex >= 0) updateEditorTitle();
      renderTabBar();
      if (kind === "folder") {
        const updated = new Set();
        for (const f of expandedFolders) {
          if (f === srcPath) updated.add(dstPath);
          else if (f.startsWith(prefix)) {
            updated.add(dstPath + f.slice(srcPath.length));
          } else updated.add(f);
        }
        expandedFolders = updated;
      }
      if (targetFolderPath) expandedFolders.add(targetFolderPath);
      clipboardEntry = null;
      await reloadFiles();
      saveState();
    }
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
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

window.setupSidebarResizer = setupSidebarResizer;
window.setupGitResizer = setupGitResizer;
window.setupAgentResizer = setupAgentResizer;
window.setupIdeSettingsResizer = setupIdeSettingsResizer;
