// sources/js/actions.js
// Действия с проектом: выбор папки, загрузка корня, «Сохранить проект»,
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
}

// ============ Сохранить проект (все открытые файлы) ============
async function saveAllOpenFiles() {
  const dirtyTabs = openTabs.filter((t) => t.isDirty);
  if (!dirtyTabs.length) {
    // Нечего сохранять — мягкое уведомление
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

  // Запоминаем активную вкладку, чтобы восстановить после сохранения всех
  const prevActive = activeTabIndex;

  for (let i = 0; i < openTabs.length; i++) {
    const tab = openTabs[i];
    if (!tab.isDirty) continue;
    try {
      // Для сохранения нужен контент именно этой вкладки.
      // Если это активная вкладка — берём из редактора, иначе — из tab.content.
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

  // Восстанавливаем активную вкладку (индекс не менялся, но на всякий случай)
  if (prevActive >= 0 && prevActive < openTabs.length) {
    activeTabIndex = prevActive;
    restoreTabState(prevActive);
  }
  renderTabBar();
  renderFileList();
  updateEditorTitle();
  saveState();

  // Уведомление
  if (saved > 0 && failed === 0) {
    projectProgressEl.textContent = `Сохранено файлов: ${saved}`;
  } else if (failed > 0) {
    // ★ Улучшение: показываем список упавших путей в title, а не только счётчик
    projectProgressEl.textContent = `Сохранено: ${saved}, ошибок: ${failed}`;
    projectProgressEl.title = "Не удалось сохранить: " + failedPaths.join(", ");
  }
  setTimeout(() => {
    if (/^Сохранено/.test(projectProgressEl.textContent)) {
      projectProgressEl.textContent = "";
      projectProgressEl.title = "";
    }
  }, 2500);
}

// ============ Закрыть проект ============
async function closeProject() {
  if (!currentRoot) {
    alert("Проект не открыт.");
    return;
  }
  // ★ ФИКС: единое подтверждение. Раньше было два confirm подряд:
  //    сначала про несохранённые, затем «Закрыть проект?». Если пользователь
  //    на первом жал OK, а на втором Cancel — проект не закрывался, но выглядело
  //    как «ничего не произошло».
  const hasDirty = openTabs.some((t) => t.isDirty);
  const question = hasDirty
    ? "В проекте есть несохранённые изменения.\n\nЗакрыть проект без сохранения?"
    : "Закрыть проект?";
  if (!confirm(question)) return;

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

  // Сбрасываем Git-панель
  if (typeof clearGitView === "function") clearGitView();

  saveState();
}

// ============ О программе ============
function showAbout() {
  alert(
    "AICH — AI Code Helper\n" +
      "Версия 1.0\n\n" +
      "Десктопный AI-помощник для анализа и редактирования кода.\n" +
      "Работает на Windows через WebView2.\n\n" +
      "© Alex_Kuzmi444, 2026",
  );
}
