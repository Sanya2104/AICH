// sources/js/actions.js
// Действия с проектом: выбор папки/файла, загрузка корня, «Сохранить проект»,
// «Закрыть проект», «О программе».

async function pickFolder() {
  if (openTabs.some((t) => t.isDirty)) {
    if (!confirm("Есть несохранённые изменения. Сменить проект?")) return;
  }
  const res = await window.ipcCall("pick-folder");
  if (!res.ok) {
    alert("Ошибка: " + res.data);
    return;
  }
  await loadRoot(res.data);
  saveState();
}

// ★ Открыть файл с диска (вне зависимости от того, открыт ли проект).
//   Если файл внутри текущего проекта — открываем как вкладку проекта,
//   иначе — как внешнюю вкладку (project не закрывается).
async function pickFile() {
  const res = await window.ipcCall("pick-file");
  if (!res.ok) {
    const msg = String(res.data || "");
    // Отмена диалога — молчим.
    if (/не выбран/i.test(msg)) return;
    alert("Ошибка: " + msg);
    return;
  }
  const absPath = String(res.data || "").trim();
  if (!absPath) return;

  if (currentRoot && isPathInside(currentRoot, absPath)) {
    // Файл внутри проекта → открываем как обычную вкладку проекта.
    const relPath = absPath.slice(currentRoot.length).replace(/^[\\/]+/, "");
    await openFile(relPath.replace(/\\/g, "/"));
    return;
  }

  // Файл вне проекта (или проект не открыт) → внешняя вкладка.
  await openExternalFile(absPath);
}

// Проверка «путь внутри root» с учётом регистра на Windows.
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

// ★ Открыть файл как внешнюю вкладку. Проект (если открыт) остаётся как есть.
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
      if (!opts.silent) alert("Ошибка: " + res.data);
      return;
    }
    dataUrl = res.data.dataUrl;
    mime = res.data.mime;
  } else {
    const res = await window.ipcCall("read-absolute-file", {
      path: absPath,
    });
    if (!res.ok) {
      if (!opts.silent) alert("Ошибка: " + res.data);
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
  } catch {}

  const res = await window.ipcCall("list-files", { root });
  if (!res.ok) {
    fileCountEl.textContent = "";
    if (!silent) alert("Не удалось: " + res.data);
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

  // ★ Фоновое обновление Git-бейджа (кол-во изменённых файлов с коммита).
  //   Не блокирует UI: если git не установлен или это не репозиторий —
  //   просто тихо скроет кружок.
  if (typeof refreshGit === "function") {
    refreshGit().catch(() => {});
  }
}

async function saveAllOpenFiles() {
  const dirtyTabs = openTabs.filter((t) => t.isDirty);
  if (!dirtyTabs.length) {
    projectProgressEl.textContent = "Все файлы уже сохранены";
    setTimeout(() => {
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
    // ★ «Сохранить проект» сохраняет только файлы проекта. Внешние
    //   вкладки (root === null) сохраняются по Ctrl+S / 💾 Сохранить.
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
  setTimeout(() => {
    if (/^Сохранено/.test(projectProgressEl.textContent)) {
      projectProgressEl.textContent = "";
      projectProgressEl.title = "";
    }
  }, 2500);

  // ★ Обновляем Git-бейдж после массового сохранения (изменения на диске).
  if (saved > 0 && typeof refreshGit === "function") {
    refreshGit().catch(() => {});
  }
}

async function closeProject() {
  if (!currentRoot) {
    alert("Проект не открыт.");
    return;
  }
  const hasDirty = openTabs.some((t) => t.isDirty);
  const question = hasDirty
    ? "В проекте есть несохранённые изменения.\n\nЗакрыть проект без сохранения?"
    : "Закрыть проект?";
  if (!confirm(question)) return;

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

  // ★ clearGitView сам сбросит и бейдж.
  if (typeof clearGitView === "function") clearGitView();

  saveState();
}

function showAbout() {
  alert(
    "AICH — AI Code Helper\n" +
      "Версия 1.0\n\n" +
      "Десктопный AI-помощник для анализа и редактирования кода.\n" +
      "Работает на Windows через WebView2.\n\n" +
      "© Alex_Kuzmi444, 2026",
  );
}
