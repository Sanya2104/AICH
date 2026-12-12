// sources/js/palette.js
// Палитра команд (Ctrl+K): поиск по командам и файлам.

const paletteState = { items: [], filtered: [], selectedIndex: 0 };

function buildPaletteItems() {
  const items = [];

  // Навигация по разделам
  items.push({
    type: "command",
    label: "📁 Проект",
    action: () => switchSection("project"),
  });
  items.push({
    type: "command",
    label: "🔍 Поиск",
    hint: "Ctrl+Shift+F",
    // ★ ФИКС: раздел поиска теперь полноценная секция, а не модалка.
    //    openSearchModal() существовал только как тонкая обёртка над
    //    switchSection("search") + фокус — оставляем его вызов, но
    //    семантически переходим на прямой switchSection, чтобы было явно.
    action: () => {
      switchSection("search");
      setTimeout(() => searchQuery.focus(), 60);
    },
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: "🌿 Git — изменения",
    action: () => switchSection("git"),
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: "🤖 ИИ агент",
    action: () => switchSection("agent"),
  });
  items.push({
    type: "command",
    label: "⚙ Настройки IDE",
    action: () => switchSection("settings"),
  });

  // Файл
  items.push({
    type: "command",
    label: "📁 Открыть проект",
    action: () => pickFolder(),
  });
  items.push({
    type: "command",
    label: "💾 Сохранить проект",
    hint: "Ctrl+Shift+S",
    action: () => saveAllOpenFiles(),
  });

  // AI
  items.push({
    type: "command",
    label: "🚀 Быстрый анализ",
    action: () => runProjectAnalysis("quick"),
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: "🔬 Полный анализ",
    action: () => runProjectAnalysis("full"),
    disabled: !currentRoot,
  });
  items.push({
    type: "command",
    label: "📦 Сжать историю",
    action: () => summarizeHistory(),
  });
  items.push({
    type: "command",
    label: "🗑️ Очистить чат",
    action: () => clearChat(),
  });

  // Режимы
  items.push({
    type: "command",
    label: thinkModeEl.checked
      ? "🧠 Отключить размышление"
      : "🧠 Включить размышление",
    action: () => {
      thinkModeEl.checked = !thinkModeEl.checked;
      thinkModeEl.dispatchEvent(new Event("change"));
    },
  });
  items.push({
    type: "command",
    label: agentModeEl.checked ? "🤖 Отключить агента" : "🤖 Включить агента",
    action: () => {
      agentModeEl.checked = !agentModeEl.checked;
      agentModeEl.dispatchEvent(new Event("change"));
    },
  });
  items.push({
    type: "command",
    label:
      autoApproveEl && autoApproveEl.checked
        ? "⚡ Отключить авто-режим"
        : "⚡ Включить авто-режим",
    action: () => {
      if (!autoApproveEl) return;
      autoApproveEl.checked = !autoApproveEl.checked;
      autoApproveEl.dispatchEvent(new Event("change"));
    },
  });

  if (selfEdit)
    items.push({
      type: "command",
      label: "🔄 Перезапустить AICH",
      action: () => restartApp(),
    });

  // Активный файл
  if (getActiveFile()) {
    items.push({
      type: "command",
      label: "💾 Сохранить файл",
      hint: "Ctrl+S",
      action: () => saveCurrentFile(),
      disabled: !isDirty(),
    });
    items.push({
      type: "command",
      label: "❌ Закрыть вкладку",
      hint: "Ctrl+W",
      action: () => closeTab(activeTabIndex),
    });
  }

  // Файлы
  for (const f of currentFiles)
    items.push({
      type: "file",
      label: "📄 " + f.path,
      hint: `${(f.size / 1024).toFixed(0)} KB`,
      action: () => {
        switchSection("project");
        openFile(f.path);
      },
    });

  return items;
}

function openCommandPalette() {
  if (commandPalette.classList.contains("open")) return;
  paletteState.items = buildPaletteItems();
  paletteState.filtered = paletteState.items.slice(0, 100);
  paletteState.selectedIndex = 0;
  cpInput.value = "";
  renderPaletteList();
  commandPalette.classList.add("open");
  setTimeout(() => cpInput.focus(), 50);
}
function closeCommandPalette() {
  commandPalette.classList.remove("open");
  cpInput.value = "";
}
function filterPalette() {
  const q = cpInput.value.trim().toLowerCase();
  if (!q) paletteState.filtered = paletteState.items.slice(0, 100);
  else
    paletteState.filtered = paletteState.items
      .filter((it) => it.label.toLowerCase().includes(q))
      .slice(0, 100);
  paletteState.selectedIndex = 0;
  renderPaletteList();
}
function renderPaletteList() {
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
    label.textContent = item.label;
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
      paletteState.selectedIndex = idx;
      renderPaletteList();
    };
    cpList.appendChild(el);
  });
  requestAnimationFrame(() => {
    const active = cpList.querySelector(".palette-item.selected");
    if (active) active.scrollIntoView({ block: "nearest" });
  });
}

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
