// sources/js/actions.js
// Действия с проектом: выбор папки/файла, загрузка корня, «Сохранить проект»,
// «Закрыть проект», «О программе».

async function pickFolder() {
  if (openTabs.some((t) => t.isDirty)) {
    if (!(await showConfirm("Есть несохранённые изменения. Сменить проект?")))
      return;
  }
  const res = await window.ipcCall("pick-folder");
  if (!res.ok) {
    showAlert("Ошибка: " + res.data);
    return;
  }
  await loadRoot(res.data);
  saveState();
}

async function pickFile() {
  const res = await window.ipcCall("pick-file");
  if (!res.ok) {
    const msg = String(res.data || "");
    if (/не выбран/i.test(msg)) return;
    showAlert("Ошибка: " + msg);
    return;
  }
  const absPath = String(res.data || "").trim();
  if (!absPath) return;

  if (currentRoot && isPathInside(currentRoot, absPath)) {
    const relPath = absPath.slice(currentRoot.length).replace(/^[\\/]+/, "");
    await openFile(relPath.replace(/\\/g, "/"));
    return;
  }

  await openExternalFile(absPath);
}

function isPathInside(root, fullPath) {
  if (!root || !fullPath) return false;
  const isWin =
    /^[A-Za-z]:[\\/]/.test(root) ||
    (typeof navigator !== "undefined" &&
      navigator.platform &&
      navigator.platform.startsWith("Win"));
  const r = isWin ? root.toLowerCase() : root;
  const f = isWin ? fullPath.toLowerCase() : fullPath;
  const normR = r.replace(/\\/g, "/").replace(/\/+$/, "");
  const normF = f.replace(/\\/g, "/");
  return normF === normR || normF.startsWith(normR + "/");
}

async function openExternalFile(absPath, opts = {}) {
  const existingIdx = openTabs.findIndex((t) => !t.root && t.path === absPath);
  if (existingIdx >= 0) {
    switchTab(existingIdx);
    if (typeof switchSection === "function") switchSection("project");
    return;
  }

  const ext = getExt(absPath);
  const isImage = IMAGE_EXTENSIONS.has(ext);

  let content = "";
  let dataUrl = "";
  let mime = "";

  if (isImage) {
    const res = await window.ipcCall("read-absolute-image", {
      path: absPath,
    });
    if (!res.ok) {
      if (!opts.silent) showAlert("Ошибка: " + res.data);
      return;
    }
    dataUrl = res.data.dataUrl;
    mime = res.data.mime;
  } else {
    const res = await window.ipcCall("read-absolute-file", {
      path: absPath,
    });
    if (!res.ok) {
      if (!opts.silent) showAlert("Ошибка: " + res.data);
      return;
    }
    content = res.data;
  }

  saveCurrentTabState();
  const isSmali = ext === ".smali";
  structureBtn.style.display = isSmali ? "" : "none";
  openTabs.push({
    path: absPath,
    root: null,
    kind: isImage ? "image" : "text",
    content,
    dataUrl,
    mime,
    isDirty: false,
    cursor: 0,
  });
  activeTabIndex = openTabs.length - 1;
  restoreTabState(activeTabIndex);
  if (isSmali) currentStructure = parseSmaliStructure(content);
  else currentStructure = null;
  updateContextUI();
  renderTabBar();
  renderFileList();
  saveState();
  if (typeof switchSection === "function") switchSection("project");
}

async function loadRoot(root, opts = {}) {
  const silent = !!opts.silent;
  currentRoot = root;
  rootPathEl.textContent = root;
  rootPathEl.title = root;
  currentFiles = [];
  openTabs.length = 0;
  activeTabIndex = -1;
  usedFiles.clear();
  expandedFolders.clear();
  fileListEl.innerHTML = "";
  renderTabBar();
  if (typeof hideImageViewer === "function") hideImageViewer();
  if (typeof clearNpmScripts === "function") clearNpmScripts();
  clearContextUI();
  fileCountEl.textContent = "Загрузка...";

  try {
    const selfRes = await window.ipcCall("is-self-edit", { root });
    if (selfRes.ok) {
      selfEdit = !!selfRes.data.isSelf;
      if (selfEditIndicator)
        selfEditIndicator.style.display = selfEdit ? "" : "none";
      if (restartBtn) restartBtn.style.display = selfEdit ? "" : "none";
    }
  } catch (e) {
    console.warn("is-self-edit failed:", e);
  }

  const res = await window.ipcCall("list-files", { root });
  if (!res.ok) {
    fileCountEl.textContent = "";
    if (!silent) showAlert("Не удалось: " + res.data);
    currentRoot = "";
    rootPathEl.textContent = "";
    selfEdit = false;
    if (selfEditIndicator) selfEditIndicator.style.display = "none";
    if (restartBtn) restartBtn.style.display = "none";
    updateContextUI();
    throw new Error(res.data);
  }
  currentFiles = res.data;
  fileCountEl.textContent = `${currentFiles.length} файлов`;
  renderFileList();
  updateContextUI();
  saveState();

  try {
    await window.ipcCall("watch-project", { root });
  } catch (e) {
    console.warn("watch-project:", e);
  }

  // Плагины: уведомить о загрузке проекта (git-refresh и т.п.)
  try {
    window.AICH?.plugins?.dispatch?.("onProjectLoaded", root);
  } catch {}

  if (typeof loadNpmScripts === "function") {
    loadNpmScripts().catch(() => {});
  }
}

async function saveAllOpenFiles() {
  const dirtyTabs = openTabs.filter((t) => t.isDirty);
  if (!dirtyTabs.length) {
    projectProgressEl.textContent = "Все файлы уже сохранены";
    clearTimeout(window._saveProgressTimeout);
    window._saveProgressTimeout = setTimeout(() => {
      if (projectProgressEl.textContent === "Все файлы уже сохранены") {
        projectProgressEl.textContent = "";
      }
    }, 2000);
    return;
  }

  let saved = 0;
  let failed = 0;
  const failedPaths = [];
  const prevActive = activeTabIndex;

  for (let i = 0; i < openTabs.length; i++) {
    const tab = openTabs[i];
    if (!tab.isDirty) continue;
    if (tab.kind === "image") continue;
    if (!tab.root) continue;
    try {
      const content = i === activeTabIndex ? getEditorValue() : tab.content;
      const res = await window.ipcCall("save-file", {
        root: currentRoot,
        path: tab.path,
        content,
      });
      if (res.ok) {
        tab.content = content;
        tab.isDirty = false;
        saved++;
      } else {
        failed++;
        failedPaths.push(tab.path);
        console.warn("Не сохранён:", tab.path, res.data);
      }
    } catch (e) {
      failed++;
      failedPaths.push(tab.path);
      console.warn("Ошибка сохранения:", tab.path, e);
    }
  }

  if (prevActive >= 0 && prevActive < openTabs.length) {
    activeTabIndex = prevActive;
    restoreTabState(prevActive);
  }
  renderTabBar();
  renderFileList();
  updateEditorTitle();
  saveState();

  if (saved > 0 && failed === 0) {
    projectProgressEl.textContent = `Сохранено файлов: ${saved}`;
  } else if (failed > 0) {
    projectProgressEl.textContent = `Сохранено: ${saved}, ошибок: ${failed}`;
    projectProgressEl.title = "Не удалось сохранить: " + failedPaths.join(", ");
  }

  clearTimeout(window._saveProgressTimeout);
  window._saveProgressTimeout = setTimeout(() => {
    if (/^Сохранено/.test(projectProgressEl.textContent)) {
      projectProgressEl.textContent = "";
      projectProgressEl.title = "";
    }
  }, 2500);

  if (saved > 0) {
    try {
      window.AICH?.plugins?.dispatch?.("onFilesSaved");
    } catch {}
  }
}

async function closeProject() {
  if (!currentRoot) {
    showAlert("Проект не открыт.");
    return;
  }
  const hasDirty = openTabs.some((t) => t.isDirty);
  const confirmOnClose = window.ideSettings?.confirmOnClose !== false;
  if (hasDirty && confirmOnClose) {
    const ok = await showConfirm(
      "В проекте есть несохранённые изменения.\n\nЗакрыть проект без сохранения?",
    );
    if (!ok) return;
  }

  if (typeof stopAllNpmRuns === "function") stopAllNpmRuns();

  try {
    await window.ipcCall("unwatch-project");
  } catch {}

  currentRoot = "";
  rootPathEl.textContent = "";
  rootPathEl.title = "";
  currentFiles = [];
  openTabs.length = 0;
  activeTabIndex = -1;
  usedFiles.clear();
  expandedFolders.clear();
  fileListEl.innerHTML = "";
  fileCountEl.textContent = "";

  if (typeof hideImageViewer === "function") hideImageViewer();
  if (typeof clearNpmScripts === "function") clearNpmScripts();
  setEditorValue("", "");
  currentStructure = null;
  if (structureBtn) structureBtn.style.display = "none";

  renderTabBar();
  updateContextUI();
  updateEditorTitle();
  clearContextUI();

  selfEdit = false;
  if (selfEditIndicator) selfEditIndicator.style.display = "none";
  if (restartBtn) restartBtn.style.display = "none";

  try {
    window.AICH?.plugins?.dispatch?.("onProjectClosed");
  } catch {}

  saveState();
}

async function closeApp() {
  if (openTabs.some((t) => t.isDirty)) {
    const ok = await showConfirm(
      "Есть несохранённые изменения. Выйти без сохранения?",
    );
    if (!ok) return;
  }
  try {
    await window.ipcCall("close-app");
  } catch {}
}

function showAbout() {
  showAlert(
    "AICH — AI Code Helper\n" +
      "Версия 1.0\n\n" +
      "Десктопный AI-помощник для анализа и редактирования кода.\n" +
      "Работает на Windows через WebView2.\n\n" +
      "© Alex_Kuzmi444, 2026",
    { title: "О программе", icon: "ℹ️", type: "info" },
  );
}

// Автосохранение при потере фокуса (если включено в настройках)
window.addEventListener("blur", () => {
  if (!window.ideSettings?.autosaveOnBlur) return;
  if (!currentRoot) return;
  if (!openTabs.some((t) => t.isDirty)) return;
  saveAllOpenFiles().catch(() => {});
});
