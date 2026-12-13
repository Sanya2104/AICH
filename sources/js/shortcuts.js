// sources/js/shortcuts.js
// Все event listeners UI: чат, тумблеры, редактор, поиск, глобальные hotkeys,
// обновление провайдеров, beforeunload.

// ============ Chat input ============
chatInputEl.addEventListener("input", resizeChatInput);
chatInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    sendMessage();
  } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    sendMessage();
  }
});

// ============ Toggles ============
// Кастомные дропдауны тулбара: режим агента и модель ИИ
function initToolbarDropdown(rootId, onSelect) {
  const root = document.getElementById(rootId);
  if (!root) return;
  const btn = root.querySelector(".dd-btn");
  const menu = root.querySelector(".dd-menu");
  if (!btn || !menu) return;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = menu.classList.toggle("open");
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  menu.querySelectorAll(".dd-item").forEach((item) => {
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelect(item.dataset.value);
      menu.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    });
  });
}
initToolbarDropdown("agentModeSelect", (value) => {
  setAgentMode(value);
  saveState();
});
initToolbarDropdown("modelSelect", (value) => {
  setModel(value);
});
// Закрытие всех дропдаунов по клику вне
document.addEventListener("click", () => {
  document.querySelectorAll(".dd-menu.open").forEach((menu) => {
    menu.classList.remove("open");
    const btn = menu.parentElement.querySelector(".dd-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
});
if (thinkToggleBtn) {
  thinkToggleBtn.addEventListener("click", () => {
    thinkingEnabled = !thinkingEnabled;
    updateAgentModeUI();
    saveState();
  });
}
updateAgentModeUI();

// ФИКС: #agentMaxSteps создаётся динамически в ide-settings.js — на момент
// выполнения shortcuts.js его ещё нет. Используем event delegation.
document.addEventListener("change", (e) => {
  if (e.target && e.target.id === "agentMaxSteps") saveState();
});

// ============ Editor textarea (fallback) ============
codeInput.addEventListener("input", () => {
  if (!isDirty()) setDirty(true);
  if (getExt(getActiveFile()) === ".smali")
    currentStructure = parseSmaliStructure(codeInput.value);
  updateTokenCounter();
  updateSelectionButton();
});
codeInput.addEventListener("select", updateSelectionButton);
codeInput.addEventListener("keyup", updateSelectionButton);
codeInput.addEventListener("mouseup", updateSelectionButton);

// ============ Search ============
searchQuery.addEventListener("input", debounceSearch);
searchQuery.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runSearch();
});

// ============ Global hotkeys ============
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (commandPalette.classList.contains("open")) closeCommandPalette();
    else openCommandPalette();
    return;
  }

  if (
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    !e.altKey &&
    e.key.toLowerCase() === "o"
  ) {
    e.preventDefault();
    if (typeof pickFile === "function") pickFile();
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
    e.preventDefault();
    switchSection("search");
    setTimeout(() => {
      if (typeof searchQuery !== "undefined" && searchQuery)
        searchQuery.focus();
    }, 60);
    return;
  }

  if (
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    e.key.toLowerCase() === "w" &&
    activeTabIndex >= 0
  ) {
    e.preventDefault();
    closeTab(activeTabIndex);
    return;
  }

  if (e.key === "Escape") {
    const openMenu = document.querySelector(".dd-menu.open");
    if (openMenu) {
      openMenu.classList.remove("open");
      const btn = openMenu.parentElement.querySelector(".dd-btn");
      if (btn) btn.setAttribute("aria-expanded", "false");
      return;
    }
    if (commandPalette.classList.contains("open")) {
      closeCommandPalette();
      return;
    }
    if (structureModal.classList.contains("open")) {
      closeStructure();
      return;
    }
    return;
  }

  const isCtrlS =
    (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s";
  if (isCtrlS && !e.altKey) {
    e.preventDefault();
    if (getActiveFile() && isDirty()) {
      saveCurrentFile();
    } else {
      saveAllOpenFiles();
    }
    return;
  }

  const isCtrlShiftS =
    (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s";
  if (isCtrlShiftS && !e.altKey) {
    e.preventDefault();
    saveAllOpenFiles();
    return;
  }
});

window.addEventListener("beforeunload", saveState);

// ============ Providers status ============
async function refreshProvidersStatus() {
  try {
    // Передаём текущий конфиг FreeLLMAPI, чтобы бэкенд знал о нём
    const freeLlmApi =
      typeof getFreeLlmApiConfig === "function" ? getFreeLlmApiConfig() : null;
    const res = await window.ipcCall("providers-status", { freeLlmApi });

    if (!res.ok) return;
    if (!Array.isArray(res.data)) return;

    // Множество отключённых моделей (для скрытия в списке и панели статуса)
    const disabled = new Set(
      Array.isArray(window.ideSettings?.disabledProviders)
        ? window.ideSettings.disabledProviders
        : [],
    );

    for (const p of res.data) {
      if (!p || typeof p.id !== "string") continue;

      const ms = getModelSelect();
      if (!ms) continue;
      const item = [...ms.querySelectorAll(".dd-item")].find(
        (o) => o.dataset.value === p.id,
      );
      if (!item) continue;
      const baseName = item.dataset.base || item.textContent;

      if (disabled.has(p.id)) {
        // Пункт уже скрыт через applyProviderVisibility; текст не трогаем
        item.textContent = baseName;
      } else if (p.available) {
        item.textContent = baseName;
      } else {
        const cooldown =
          typeof p.cooldownLeftMs === "number" ? p.cooldownLeftMs : 0;
        const left = Math.ceil(cooldown / 1000);
        item.textContent = `${baseName} (⏸ ${left}с)`;
      }
    }

    renderAgentStatusList(res.data);
  } catch {}
}

function renderAgentStatusList(providers) {
  const listEl = document.getElementById("agentStatusList");
  if (!listEl) return;

  // Скрываем отключённые модели из панели «Статус ИИ»
  const disabled = new Set(
    Array.isArray(window.ideSettings?.disabledProviders)
      ? window.ideSettings.disabledProviders
      : [],
  );
  const filtered = (providers || []).filter((p) => !disabled.has(p.id));

  if (!filtered.length) {
    listEl.innerHTML =
      '<div class="agent-empty">Все модели отключены в настройках</div>';
    return;
  }

  listEl.innerHTML = "";
  for (const p of filtered) {
    const item = document.createElement("div");
    item.className = "agent-status-item";

    const name = document.createElement("span");
    name.className = "agent-status-name";
    name.textContent = p.name;
    name.title = p.name;

    const badge = document.createElement("span");
    badge.className = "status-badge";

    if (p.isActive) {
      badge.classList.add("status-working");
      badge.textContent = "В работе";
    } else if (!p.available) {
      badge.classList.add("status-cooldown");
      const sec = Math.ceil(p.cooldownLeftMs / 1000);
      badge.textContent = `Кулдаун (${sec}с)`;
    } else {
      badge.classList.add("status-online");
      badge.textContent = "Онлайн";
    }

    item.appendChild(name);
    item.appendChild(badge);
    listEl.appendChild(item);
  }
}

function toggleAgentStatus() {
  const section = document.getElementById("agentStatusSection");
  if (!section) return;
  section.classList.toggle("collapsed");
}

window.toggleAgentStatus = toggleAgentStatus;

// Запускаем поллинг каждые 1 секунду для более оперативного отображения.
// ФИКС: пропускаем тик, если окно скрыто — не дёргаем IPC зря.
setInterval(() => {
  if (!document.hidden) refreshProvidersStatus();
}, 1000);
setTimeout(refreshProvidersStatus, 500);
