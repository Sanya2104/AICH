// sources/js/actions.js
// Действия с проектом: выбор папки и загрузка корня.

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
