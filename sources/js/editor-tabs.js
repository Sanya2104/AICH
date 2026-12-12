// sources/js/editor-tabs.js
// Вкладки редактора: рендер таб-бара, сохранение/восстановление состояния
// вкладки, переключение, закрытие, открытие файла с диска.

function renderTabBar() {
  if (!editorTabBar) return;
  if (!openTabs.length) {
    editorTabBar.style.display = "none";
    editorTabBar.innerHTML = "";
    return;
  }
  editorTabBar.style.display = "";
  editorTabBar.innerHTML = "";
  for (let i = 0; i < openTabs.length; i++) {
    const tab = openTabs[i];
    const el = document.createElement("div");
    el.className = "editor-tab" + (i === activeTabIndex ? " active" : "");
    el.title = tab.path;
    if (!tab.root) {
      const extMark = document.createElement("span");
      extMark.className = "tab-external-mark";
      extMark.textContent = "↗";
      extMark.title = "Внешний файл (вне проекта)";
      el.appendChild(extMark);
    }
    const nameSpan = document.createElement("span");
    nameSpan.className = "tab-name";
    nameSpan.textContent = tab.path.split("/").pop() || tab.path;
    el.appendChild(nameSpan);
    if (tab.kind === "image") {
      const img = document.createElement("span");
      img.className = "tab-image-mark";
      img.textContent = "🖼";
      el.appendChild(img);
    }
    if (tab.isDirty) {
      const star = document.createElement("span");
      star.className = "tab-dirty";
      star.textContent = "*";
      el.appendChild(star);
    }
    const closeBtn = document.createElement("span");
    closeBtn.className = "tab-close";
    closeBtn.textContent = "×";
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      closeTab(i);
    };
    el.appendChild(closeBtn);
    el.onclick = () => switchTab(i);
    editorTabBar.appendChild(el);
  }
  requestAnimationFrame(() => {
    const active = editorTabBar.querySelector(".editor-tab.active");
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function saveCurrentTabState() {
  if (activeTabIndex < 0) return;
  const tab = openTabs[activeTabIndex];
  if (!tab || tab.kind === "image") return;
  tab.content = getEditorValue();
  tab.cursor = isCmActive()
    ? window.cm.instance.getCursor()
    : codeInput.selectionStart;
}

function restoreTabState(index) {
  const tab = openTabs[index];
  if (!tab) return;

  // ★ ФИКС: синхронизация видимости structureBtn
  structureBtn.style.display =
    tab.path && getExt(tab.path) === ".smali" ? "" : "none";

  if (tab.kind === "image") {
    showImageViewer(tab.dataUrl, tab.path);
    updateEditorTitle();
    renderFileList();
    updateTokenCounter();
    updateSelectionButton();
    return;
  }
  hideImageViewer();
  setEditorValue(tab.content, tab.path);
  if (isCmActive() && tab.cursor !== undefined)
    window.cm.instance.setCursor(tab.cursor);
  else if (!isCmActive()) {
    try {
      codeInput.setSelectionRange(tab.cursor || 0, tab.cursor || 0);
    } catch {}
  }
  updateEditorTitle();
  renderFileList();
  updateTokenCounter();
  updateSelectionButton();
}

function switchTab(index) {
  if (index === activeTabIndex) return;
  if (index < 0 || index >= openTabs.length) return;
  saveCurrentTabState();
  activeTabIndex = index;
  restoreTabState(index);
  updateContextUI();
  renderTabBar();
  saveState();
}

async function closeTab(index) {
  if (index < 0 || index >= openTabs.length) return;
  const tab = openTabs[index];
  if (tab.isDirty) {
    if (!confirm(`В файле ${tab.path} есть несохранённые изменения. Закрыть?`))
      return;
  }
  const wasActive = index === activeTabIndex;
  openTabs.splice(index, 1);
  if (!openTabs.length) {
    activeTabIndex = -1;
    hideImageViewer();
    setEditorValue("", "");
    currentStructure = null;
    structureBtn.style.display = "none";
    if (xmlPreviewPanel) xmlPreviewPanel.style.display = "none";
    if (mdPreviewPanel) mdPreviewPanel.style.display = "none";
    updateContextUI();
  } else if (wasActive) {
    const newIndex = Math.min(index, openTabs.length - 1);
    activeTabIndex = newIndex;
    restoreTabState(newIndex);
    // ★ ФИКС: при закрытии активной вкладки обязательно обновляем контекст
    updateContextUI();
  } else if (index < activeTabIndex) activeTabIndex--;
  renderTabBar();
  renderFileList();
  saveState();
}

async function openFile(relPath, opts = {}) {
  const existingIdx = openTabs.findIndex((t) => t.path === relPath);
  if (existingIdx >= 0) {
    switchTab(existingIdx);
    if (typeof switchSection === "function") switchSection("project");
    return;
  }

  const ext = getExt(relPath);
  if (IMAGE_EXTENSIONS.has(ext)) {
    const res = await window.ipcCall("read-image", {
      root: currentRoot,
      path: relPath,
    });
    if (!res.ok) {
      alert("Ошибка: " + res.data);
      return;
    }
    saveCurrentTabState();
    openTabs.push({
      path: relPath,
      root: currentRoot,
      kind: "image",
      content: "",
      dataUrl: res.data.dataUrl,
      mime: res.data.mime,
      isDirty: false,
      cursor: 0,
    });
    activeTabIndex = openTabs.length - 1;
    structureBtn.style.display = "none";
    currentStructure = null;
    restoreTabState(activeTabIndex);
    updateContextUI();
    expandPathTo(relPath);
    renderTabBar();
    renderFileList();
    saveState();
    if (typeof switchSection === "function") switchSection("project");
    requestAnimationFrame(() => {
      const activeEl = fileListEl.querySelector("li.active");
      if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
    });
    return;
  }

  const res = await window.ipcCall("read-file", {
    root: currentRoot,
    path: relPath,
  });
  if (!res.ok) {
    alert("Ошибка: " + res.data);
    return;
  }
  saveCurrentTabState();
  const isSmali = ext === ".smali";
  structureBtn.style.display = isSmali ? "" : "none";
  openTabs.push({
    path: relPath,
    root: currentRoot,
    kind: "text",
    content: res.data,
    isDirty: false,
    cursor: 0,
  });
  activeTabIndex = openTabs.length - 1;
  restoreTabState(activeTabIndex);
  if (isSmali) currentStructure = parseSmaliStructure(res.data);
  else currentStructure = null;
  updateContextUI();
  expandPathTo(relPath);
  renderTabBar();
  renderFileList();
  saveState();
  if (typeof switchSection === "function") switchSection("project");
  requestAnimationFrame(() => {
    const activeEl = fileListEl.querySelector("li.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  });
}
