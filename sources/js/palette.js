// sources/js/palette.js
// Палитра команд (Ctrl+K): поиск по командам и файлам.

const paletteState = { items: [], filtered: [], selectedIndex: 0 };

// Экранирование текста для вставки в innerHTML (path и т.п.).
function _escapeLabel(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
// Извлечение текста из label (без HTML-тегов) — для фильтрации поиска.
function _labelText(label) {
  return String(label ?? "").replace(/<[^>]*>/g, "");
}

function buildPaletteItems() {
  const items = [];

  items.push({
    type: "command",
    label: '<i class="ti ti-folder"></i> Проект',
    action: () => switchSection("project"),
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-robot"></i> ИИ агент',
    action: () => switchSection("agent"),
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-settings"></i> Настройки IDE',
    action: () => switchSection("settings"),
  });

  // Команды плагинов (Поиск, Git, Терминал, Logcat, …)
  if (window.AICH && window.AICH.plugins) {
    try {
      const pluginCmds = window.AICH.plugins.getPaletteCommands();
      for (const cmd of pluginCmds) {
        items.push({
          type: "command",
          label: cmd.label,
          hint: cmd.hint || "",
          action: cmd.action,
          disabled: !!cmd.disabled,
        });
      }
    } catch (e) {
      console.warn("palette: plugin commands failed:", e);
    }
  }

  items.push({
    type: "command",
    label: '<i class="ti ti-folder"></i> Открыть проект',
    action: () => pickFolder(),
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-device-floppy"></i> Сохранить проект',
    hint: "Ctrl+Shift+S",
    action: () => saveAllOpenFiles(),
  });

  items.push({
    type: "command",
    label: '<i class="ti ti-rocket"></i> Быстрый анализ проекта',
    action: () => runProjectAnalysis("quick"),
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-microscope"></i> Полный анализ проекта',
    action: () => runProjectAnalysis("full"),
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-package"></i> Сжать историю',
    action: () => summarizeHistory(),
  });
  items.push({
    type: "command",
    label: '<i class="ti ti-trash"></i> Очистить чат',
    action: () => clearChat(),
  });

  items.push({
    type: "command",
    label: thinkingEnabled
      ? '<i class="ti ti-brain"></i> Отключить размышление'
      : '<i class="ti ti-brain"></i> Включить размышление',
    action: () => {
      thinkingEnabled = !thinkingEnabled;
      if (typeof updateReasoningUI === "function") updateReasoningUI();
      saveState();
    },
  });

  {
    // Уровень размышления (Низкий/Средний/Высокий).
    const levelLabels = {
      low: "Низкий",
      medium: "Средний",
      high: "Высокий",
    };
    for (const lvl of ["low", "medium", "high"]) {
      items.push({
        type: "command",
        label: `<i class="ti ti-brain"></i> Размышление: ${levelLabels[lvl]}` + (reasoningLevel === lvl ? " (текущий)" : ""),
        disabled: reasoningLevel === lvl,
        action: () => {
          setReasoningLevel(lvl);
          saveState();
        },
      });
    }
  }

  {
    // Доступ: Полный / Только чтение + Без подтверждений.
    const accessItems = [
      { label: '<i class="ti ti-shield"></i> Доступ: Полный', active: accessMode === "full", action: () => setAccessMode("full") },
      { label: '<i class="ti ti-eye"></i> Доступ: Только чтение', active: accessMode === "read", action: () => setAccessMode("read") },
      { label: autoApproveEnabled ? '<i class="ti ti-bolt"></i> Подтверждения: выкл' : '<i class="ti ti-circle-check"></i> Подтверждения: вкл', active: false, action: () => setAutoApprove(!autoApproveEnabled) },
    ];
    for (const it of accessItems) {
      items.push({
        type: "command",
        label: it.label + (it.active ? " (текущий)" : ""),
        disabled: it.active,
        action: () => {
          it.action();
          saveState();
        },
      });
    }
  }

  if (selfEdit)
    items.push({
      type: "command",
      label: '<i class="ti ti-refresh"></i> Перезапустить AICH',
      action: () => restartApp(),
    });

  if (getActiveFile()) {
    items.push({
      type: "command",
      label: '<i class="ti ti-device-floppy"></i> Сохранить файл',
      hint: "Ctrl+S",
      action: () => saveCurrentFile(),
      disabled: !isDirty(),
    });
    items.push({
      type: "command",
      label: '<i class="ti ti-circle-x"></i> Закрыть вкладку',
      hint: "Ctrl+W",
      action: () => closeTab(activeTabIndex),
    });
  }

  if (Array.isArray(currentFiles)) {
    for (const f of currentFiles) {
      items.push({
        type: "file",
        label: '<i class="ti ti-file-text"></i> ' + _escapeLabel(f.path),
        hint: `${(f.size / 1024).toFixed(0)} KB`,
        action: () => {
          switchSection("project");
          openFile(f.path);
        },
      });
    }
  }

  return items;
}

function openCommandPalette() {
  if (!commandPalette) return;
  if (commandPalette.classList.contains("open")) return;
  paletteState.items = buildPaletteItems();
  paletteState.filtered = paletteState.items.slice(0, 100);
  paletteState.selectedIndex = 0;
  if (cpInput) cpInput.value = "";
  renderPaletteList();
  commandPalette.classList.add("open");
  setTimeout(() => {
    if (cpInput) cpInput.focus();
  }, 50);
}

function closeCommandPalette() {
  if (!commandPalette) return;
  commandPalette.classList.remove("open");
  if (cpInput) cpInput.value = "";
}

function filterPalette() {
  if (!cpInput) return;
  const q = cpInput.value.trim().toLowerCase();
  if (!q) paletteState.filtered = paletteState.items.slice(0, 100);
  else
    paletteState.filtered = paletteState.items
      .filter((it) => _labelText(it.label).toLowerCase().includes(q))
      .slice(0, 100);
  paletteState.selectedIndex = 0;
  renderPaletteList();
}

function renderPaletteList() {
  if (!cpList) return;
  cpList.innerHTML = "";
  if (!paletteState.filtered.length) {
    cpList.innerHTML = '<div class="palette-empty">Ничего не найдено</div>';
    return;
  }
  let lastType = null;
  paletteState.filtered.forEach((item, idx) => {
    if (item.type !== lastType) {
      const section = document.createElement("div");
      section.className = "palette-section";
      section.textContent = item.type === "command" ? "Команды" : "Файлы";
      cpList.appendChild(section);
      lastType = item.type;
    }
    const el = document.createElement("div");
    el.className =
      "palette-item" + (idx === paletteState.selectedIndex ? " selected" : "");
    if (item.disabled) el.style.opacity = "0.5";
    const label = document.createElement("span");
    label.className = "pi-label";
    label.innerHTML = item.label;
    const hint = document.createElement("span");
    hint.className = "pi-hint";
    hint.textContent = item.hint || "";
    el.appendChild(label);
    el.appendChild(hint);
    el.onclick = () => {
      if (item.disabled) return;
      closeCommandPalette();
      item.action();
    };
    el.onmouseenter = () => {
      // Точечное переключение selected — без полного renderPaletteList()
      // (пересборка DOM на каждый навод мыши).
      if (paletteState.selectedIndex === idx) return;
      paletteState.selectedIndex = idx;
      const prev = cpList.querySelector(".palette-item.selected");
      if (prev) prev.classList.remove("selected");
      el.classList.add("selected");
    };
    cpList.appendChild(el);
  });
  requestAnimationFrame(() => {
    const active = cpList.querySelector(".palette-item.selected");
    if (active) active.scrollIntoView({ block: "nearest" });
  });
}

if (cpInput) {
  cpInput.addEventListener("input", filterPalette);
  cpInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      paletteState.selectedIndex = Math.min(
        paletteState.selectedIndex + 1,
        paletteState.filtered.length - 1,
      );
      renderPaletteList();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      paletteState.selectedIndex = Math.max(paletteState.selectedIndex - 1, 0);
      renderPaletteList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = paletteState.filtered[paletteState.selectedIndex];
      if (item && !item.disabled) {
        closeCommandPalette();
        item.action();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeCommandPalette();
    }
  });
}
