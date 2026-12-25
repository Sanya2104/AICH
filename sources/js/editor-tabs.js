// sources/js/editor-tabs.js
// Вкладки редактора: рендер таб-бара, сохранение/восстановление состояния
// вкладки, переключение, закрытие, открытие файла с диска.

function updateTabBarNavState() {
  const prev = document.getElementById("editorTabPrev");
  const next = document.getElementById("editorTabNext");
  if (!editorTabBar) return;
  const max = Math.max(0, editorTabBar.scrollWidth - editorTabBar.clientWidth);
  const hasOverflow = max > 1;
  if (prev) prev.disabled = !hasOverflow || editorTabBar.scrollLeft <= 0;
  if (next) next.disabled = !hasOverflow || editorTabBar.scrollLeft >= max - 1;
}

function scrollTabsBy(dx) {
  if (!editorTabBar) return;
  editorTabBar.scrollLeft += dx;
  updateTabBarNavState();
}

function renderTabBar() {
  if (!editorTabBar) return;
  const wrap = document.getElementById("editorTabBarWrap");
  if (!openTabs.length) {
    if (wrap) wrap.style.display = "none";
    editorTabBar.style.display = "none";
    editorTabBar.innerHTML = "";
    updateTabBarNavState();
    return;
  }
  if (wrap) wrap.style.display = "";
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
      img.innerHTML = '<i class="ti ti-photo"></i>';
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
    closeBtn.innerHTML = '<i class="ti ti-x"></i>';
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      // Стабильный идентификатор — сама ссылка на вкладку (индекс к
      // моменту клика мог устареть, если массив сдвинулся).
      closeTab(tab);
    };
    el.appendChild(closeBtn);
    el.onclick = () => switchTab(i);
    editorTabBar.appendChild(el);
  }
  requestAnimationFrame(() => {
    const active = editorTabBar.querySelector(".editor-tab.active");
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateTabBarNavState();
  });
  setTimeout(updateTabBarNavState, 0);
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

  if (tab.kind === "image") {
    showImageViewer(tab.dataUrl, tab.path);
    updateEditorTitle();
    renderFileList();
    updateTokenCounter();
    updateSelectionButton();
    try {
      window.AICH?.plugins?.dispatch?.("onTabChanged", tab.path);
    } catch {}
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
  // Запомненная позиция скролла (Настройки → Редактор). Накладывается
  // поверх прокрутки к курсору: приоритет у строки, где работа остановились.
  if (typeof window.EditorScrollMemory === "object") {
    try {
      window.EditorScrollMemory.applyAfterOpen(tab);
    } catch {}
  }
  updateEditorTitle();
  renderFileList();
  updateTokenCounter();
  updateSelectionButton();
  try {
    window.AICH?.plugins?.dispatch?.("onTabChanged", tab.path);
  } catch {}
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

async function closeTab(indexOrTab) {
  // Принимает индекс ИЛИ сам объект вкладки (кнопка в тах-баре передаёт
  // ссылку — она стабильна, индекс мог устареть).
  const index =
    typeof indexOrTab === "number" ? indexOrTab : openTabs.indexOf(indexOrTab);
  if (index < 0 || index >= openTabs.length) return;
  const tab = openTabs[index];
  if (tab.isDirty) {
    const ok = await showConfirm(
      `В файле ${tab.path} есть несохранённые изменения. Закрыть?`,
    );
    if (!ok) return;
    // За время диалога openTabs мог сдвинуться — работаем по ССЫЛКЕ
    // на вкладку, а не по захваченному индексу.
    const curIdx = openTabs.indexOf(tab);
    if (curIdx < 0) return; // вкладку уже закрыли — ничего не делаем
    index = curIdx;
  }
  const wasActive = index === activeTabIndex;
  const closedPath = tab.path;
  if (typeof detachedChatFiles !== "undefined") {
    detachedChatFiles.delete(closedPath);
  }
  if (typeof manualChatAttachments !== "undefined") {
    manualChatAttachments.delete(closedPath);
  }
  openTabs.splice(index, 1);
  try {
    window.AICH?.plugins?.dispatch?.("onFileClosed", closedPath);
  } catch {}
  if (!openTabs.length) {
    activeTabIndex = -1;
    hideImageViewer();
    setEditorValue("", "");
    updateContextUI();
    try {
      window.AICH?.plugins?.dispatch?.("onTabChanged", "");
    } catch {}
  } else if (wasActive) {
    const newIndex = Math.min(index, openTabs.length - 1);
    activeTabIndex = newIndex;
    restoreTabState(newIndex);
    updateContextUI();
  } else if (index < activeTabIndex) activeTabIndex--;
  renderTabBar();
  renderFileList();
  saveState();
}

async function openFile(relPath, opts = {}) {
  // Дедупликация только по path коллидировала внешний файл
  // и проектный с одинаковым именем. Ключ — root + "::" + path.
  const _tabKey = (t) => (t.root || "") + "::" + t.path;
  const myKey = currentRoot + "::" + relPath;
  const existingIdx = openTabs.findIndex((t) => _tabKey(t) === myKey);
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
      showAlert("Ошибка: " + res.data);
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
    restoreTabState(activeTabIndex);
    updateContextUI();
    expandPathTo(relPath);
    renderTabBar();
    renderFileList();
    saveState();
    try {
      window.AICH?.plugins?.dispatch?.("onFileOpened", relPath);
    } catch {}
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
    showAlert("Ошибка: " + res.data);
    return;
  }
  saveCurrentTabState();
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
  updateContextUI();
  expandPathTo(relPath);
  renderTabBar();
  renderFileList();
  saveState();
  try {
    window.AICH?.plugins?.dispatch?.("onFileOpened", relPath);
  } catch {}
  if (typeof switchSection === "function") switchSection("project");
  requestAnimationFrame(() => {
    const activeEl = fileListEl.querySelector("li.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  });
}

(function setupEditorTabNav() {
  const prev = document.getElementById("editorTabPrev");
  const next = document.getElementById("editorTabNext");

  if (prev) {
    prev.addEventListener("click", () => {
      const step = Math.max(120, (editorTabBar?.clientWidth || 300) * 0.7);
      scrollTabsBy(-step);
    });
  }
  if (next) {
    next.addEventListener("click", () => {
      const step = Math.max(120, (editorTabBar?.clientWidth || 300) * 0.7);
      scrollTabsBy(step);
    });
  }

  if (editorTabBar) {
    editorTabBar.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          editorTabBar.scrollLeft += e.deltaY;
          e.preventDefault();
        } else if (e.deltaX) {
          editorTabBar.scrollLeft += e.deltaX;
          e.preventDefault();
        }
      },
      { passive: false },
    );
    editorTabBar.addEventListener("scroll", updateTabBarNavState, {
      passive: true,
    });
  }

  window.addEventListener("resize", updateTabBarNavState);
  setTimeout(updateTabBarNavState, 0);
})();
