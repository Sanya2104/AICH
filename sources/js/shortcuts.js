// sources/js/shortcuts.js
// Все event listeners UI: чат, тумблеры, редактор, глобальные hotkeys,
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
// Делегирование: обработчик на .dd-menu, а не на каждом .dd-item.
// Клавиатурная навигация: ArrowUp/ArrowDown/Home/End/Escape.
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

  // Клавиатура на кнопке: ArrowDown/ArrowUp открывают меню и фокусируют
  // первый (или последний) активный пункт.
  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!menu.classList.contains("open")) {
        menu.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
      }
      const items = [...menu.querySelectorAll(".dd-item:not(.disabled)")];
      if (items.length) {
        const target =
          e.key === "ArrowDown" ? items[0] : items[items.length - 1];
        target.focus();
      }
    }
  });

  menu.addEventListener("click", (e) => {
    const item = e.target.closest(".dd-item");
    if (!item || !menu.contains(item)) return;
    if (item.classList.contains("disabled")) return;
    e.stopPropagation();
    onSelect(item.dataset.value);
    menu.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
  });

  // Клавиатура в открытом меню.
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll(".dd-item:not(.disabled)")];
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1) % items.length].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length].focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      menu.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
      btn.focus();
    }
    // Enter / Space обрабатывается браузером → click на .dd-item.
  });
}
initToolbarDropdown("accessSelect", async (value) => {
  // Для «Полный доступ» / «В рабочей среде» — спросить: с подтверждением
  // или авто. Для «Только чтение» — не спрашиваем (агент не меняет файлы).
  if (value === "full" || value === "sandbox") {
    const withConfirm = await showConfirm(
      "Режим «" +
        (value === "full" ? "Полный доступ" : "В рабочей среде") +
        "».\n\n" +
        "Как агент выполняет действия (изменение файлов, shell)?\n\n" +
        "• OK — с подтверждением каждого действия\n" +
        "• Отмена — автоматически, без подтверждений",
      { type: "question", title: "Подтверждение действий" },
    );
    setAccessMode(value, !withConfirm);
  } else {
    setAccessMode(value);
  }
  saveState();
});
initToolbarDropdown("reasoningSelect", (value) => {
  setReasoningLevel(value);
  saveState();
});
initToolbarDropdown("modelSelect", (value) => {
  setModel(value);
});
document.addEventListener("click", () => {
  document.querySelectorAll(".dd-menu.open").forEach((menu) => {
    menu.classList.remove("open");
    const btn = menu.parentElement.querySelector(".dd-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
});
// Кнопка «+» (прикрепить файлы) — поповер с выбором источника.
const _attachBtn = document.getElementById("attachBtn");
if (_attachBtn) {
  _attachBtn.addEventListener("click", () => {
    if (typeof openAttachPopover === "function") openAttachPopover();
  });
}
updateAccessUI();
updateReasoningUI();

document.addEventListener("change", (e) => {
  if (e.target && e.target.id === "agentMaxSteps") saveState();
});

// ============ Editor textarea (fallback) ============
codeInput.addEventListener("input", () => {
  if (!isDirty()) setDirty(true);
  updateTokenCounter();
  updateSelectionButton();
});
codeInput.addEventListener("select", updateSelectionButton);
codeInput.addEventListener("keyup", updateSelectionButton);
codeInput.addEventListener("mouseup", updateSelectionButton);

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
    return;
  }
  const isCtrlS =
    (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s";
  if (isCtrlS && !e.altKey) {
    e.preventDefault();
    if (getActiveFile() && isDirty()) saveCurrentFile();
    else saveAllOpenFiles();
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

// ============ Model select: populate из providers-list ============

// Заполняет .dd-menu в #modelSelect: сохраняет auto, добавляет все
// модели из реестра (отсортированы по priority).
// Вызывается из boot.js после ipc-вызова providers-list.
function populateModelSelect(providersList) {
  const ms = getModelSelect();
  if (!ms) return;
  const menu = ms.querySelector(".dd-menu");
  if (!menu) return;

  const autoItem =
    [...menu.querySelectorAll(".dd-item")].find(
      (o) => o.dataset.value === "auto",
    ) ||
    (() => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dd-item";
      btn.dataset.value = "auto";
      btn.dataset.base = "Авто (fallback)";
      btn.setAttribute("role", "option");
      btn.innerHTML = '<i class="ti ti-robot"></i> Авто (fallback)';
      return btn;
    })();

  menu.innerHTML = "";
  menu.appendChild(autoItem);

  const sorted = [...providersList].sort(
    (a, b) => (a.priority ?? 1000) - (b.priority ?? 1000),
  );

  for (const p of sorted) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "dd-item";
    item.dataset.value = p.id;
    item.dataset.base = p.name;
    // Иконка модели (Tabler <i>) + название; data-base — чистый текст.
    item.innerHTML = (p.icon ? p.icon + " " : "") + Utils.escapeHtml(p.name);
    item.setAttribute("role", "option");
    if (p.configurable && p.configurable.key) {
      item.dataset.configurable = p.configurable.key;
    }
    menu.appendChild(item);
  }

  if (typeof applyModelUI === "function") applyModelUI();
}

window.populateModelSelect = populateModelSelect;

// ============ Providers status ============

// Обновляет подписи в выпадающем списке моделей:
//   disabled → "Name (выкл)"
//   в кулдауне → "Name (⏸ Nс)"
//   доступна → "Name"
function updateModelSelectProvidersStatus(providers) {
  const disabled = new Set(
    Array.isArray(window.ideSettings?.disabledProviders)
      ? window.ideSettings.disabledProviders
      : [],
  );
  const ms = getModelSelect();
  if (!ms) return;

  for (const p of providers) {
    if (!p || typeof p.id !== "string") continue;
    const item = [...ms.querySelectorAll(".dd-item")].find(
      (o) => o.dataset.value === p.id,
    );
    if (!item) continue;
    const baseName = item.dataset.base || item.textContent;
    // Сохраняем иконку <i class="ti …">: textContent затирал бы её.
    const iconMatch = item.innerHTML.match(/^\s*(<i\b[^>]*>.*?<\/i>)/);
    const iconHtml = iconMatch ? iconMatch[1] : "";
    let label;
    if (disabled.has(p.id)) {
      label = `${baseName} (выкл)`;
    } else if (p.available) {
      label = baseName;
    } else {
      const cooldown =
        typeof p.cooldownLeftMs === "number" ? p.cooldownLeftMs : 0;
      const left = Math.ceil(cooldown / 1000);
      label = `${baseName} (⏸ ${left}с)`;
    }
    item.innerHTML =
      (iconHtml ? iconHtml + " " : "") + Utils.escapeHtml(label);
  }
}

let providersPingInProgress = false;

async function refreshProvidersStatus() {
  if (providersPingInProgress) return;
  try {
    const providerConfigs =
      typeof getProviderConfigs === "function" ? getProviderConfigs() : {};
    const res = await window.ipcCall("providers-status", { providerConfigs });
    if (!res.ok) return;
    if (!Array.isArray(res.data)) return;
    updateModelSelectProvidersStatus(res.data);
    renderAgentStatusList(res.data);
  } catch {}
}

async function pingProvidersNow() {
  if (providersPingInProgress) return;
  providersPingInProgress = true;

  const btn = document.getElementById("agentStatusRefreshBtn");
  const prevText = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="ti ti-hourglass"></i>';
  }

  try {
    const providerConfigs =
      typeof getProviderConfigs === "function" ? getProviderConfigs() : {};
    const res = await window.ipcCall("providers-ping", { providerConfigs });
    if (res.ok && Array.isArray(res.data)) {
      updateModelSelectProvidersStatus(res.data);
      renderAgentStatusList(res.data);
    }
  } catch {
  } finally {
    providersPingInProgress = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevText || '<i class="ti ti-refresh"></i>';
    }
  }
}

function renderAgentStatusList(providers) {
  const listEl = document.getElementById("agentStatusList");
  if (!listEl) return;
  const disabled = new Set(
    Array.isArray(window.ideSettings?.disabledProviders)
      ? window.ideSettings.disabledProviders
      : [],
  );
  const filtered = (providers || []).filter((p) => {
    if (disabled.has(p.id)) return false;
    return true;
  });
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
    // p.name может содержать иконку (<i …>) в начале — иконку оставляем
    // как HTML, текстовую часть экранируем (как в populateModelSelect).
    const rawName = String(p.name ?? "");
    const nameIconMatch = rawName.match(/^\s*(<i\b[^>]*>.*?<\/i>)([\s\S]*)$/);
    name.innerHTML = nameIconMatch
      ? nameIconMatch[1] + " " + Utils.escapeHtml(nameIconMatch[2].trim())
      : Utils.escapeHtml(rawName);
    name.title = rawName.replace(/<[^>]*>/g, "").trim();
    const badge = document.createElement("span");
    badge.className = "status-badge";
    if (p.isActive) {
      badge.classList.add("status-working");
      badge.textContent = "В работе";
    } else if (!p.available) {
      badge.classList.add("status-cooldown");
      const sec = Math.ceil((Number(p.cooldownLeftMs) || 0) / 1000);
      badge.textContent = `Кулдаун (${sec}с)`;
    } else {
      switch (p.status) {
        case "ok":
          badge.classList.add("status-online");
          badge.textContent = "Онлайн";
          break;
        case "offline":
          badge.classList.add("status-offline");
          badge.textContent = "Оффлайн";
          break;
        case "error":
          badge.classList.add("status-error");
          badge.textContent = "Ошибка";
          break;
        case "timeout":
          badge.classList.add("status-timeout");
          badge.textContent = "Таймаут";
          break;
        case "empty":
          badge.classList.add("status-error");
          badge.textContent = "Пустой ответ";
          break;
        case "cooldown":
          badge.classList.add("status-cooldown");
          badge.textContent = "Кулдаун";
          break;
        case "unknown":
        default:
          badge.classList.add("status-unknown");
          badge.textContent = "Не проверялся";
          break;
      }
    }
    const tip = [];
    if (p.lastLatencyMs != null) tip.push(`⏱ ${p.lastLatencyMs}ms`);
    if (p.lastSuccessAt) {
      const ago = Math.max(
        0,
        Math.round((Date.now() - p.lastSuccessAt) / 1000),
      );
      tip.push(`✓ ${ago}с назад`);
    }
    if (p.consecutiveFailures && p.consecutiveFailures > 1) {
      tip.push(`✗ ${p.consecutiveFailures} ошибок подряд`);
    }
    if (p.lastError) tip.push(`✗ ${p.lastError}`);
    if (p.status === "unknown") tip.push("модель ещё не вызывалась");
    if (p.status === "offline" && p.lastCheckedAt) {
      const ago = Math.max(
        0,
        Math.round((Date.now() - p.lastCheckedAt) / 1000),
      );
      tip.push(`проверено ${ago}с назад`);
    }
    if (tip.length) badge.title = tip.join(" · ");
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
window.pingProvidersNow = pingProvidersNow;

// ============ Логи ИИ ============
const AI_LOGS_OPEN_KEY = "aich.aiLogsOpen";
let aiLogsOpen = (() => {
  try {
    const v = localStorage.getItem(AI_LOGS_OPEN_KEY);
    if (v === null) return true;
    return v === "1";
  } catch {
    return true;
  }
})();

function applyAILogsOpen() {
  const section = document.getElementById("agentLogsSection");
  if (!section) return;
  section.classList.toggle("collapsed", !aiLogsOpen);
  const arrow = document.getElementById("agentLogsArrow");
  if (arrow) arrow.innerHTML = aiLogsOpen ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';
}

function toggleAgentLogs() {
  aiLogsOpen = !aiLogsOpen;
  applyAILogsOpen();
  try {
    localStorage.setItem(AI_LOGS_OPEN_KEY, aiLogsOpen ? "1" : "0");
  } catch {}
  if (aiLogsOpen) refreshAILogs();
}

async function refreshAILogs() {
  try {
    const res = await window.ipcCall("ai-logs-get", { limit: 200 });
    if (res.ok && res.data && Array.isArray(res.data.logs)) {
      renderAILogs(res.data.logs);
    }
  } catch {}
}

function renderAILogs(logs) {
  const listEl = document.getElementById("agentLogsList");
  const countEl = document.getElementById("agentLogsCount");
  if (!listEl) return;
  if (countEl) countEl.textContent = logs.length ? String(logs.length) : "";
  if (!logs.length) {
    listEl.innerHTML = '<div class="agent-empty">Логов пока нет</div>';
    return;
  }
  const sorted = [...logs].reverse();
  listEl.innerHTML = "";
  for (const log of sorted) {
    const el = document.createElement("div");
    el.className = "agent-log-item";

    const timeStr = log.ts
      ? new Date(log.ts).toLocaleTimeString("ru-RU", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      : "--:--:--";

    const statusIcon =
      {
        ok: "circle-check",
        error: "circle-x",
        timeout: "clock",
        empty: "circle",
        cooldown: "refresh",
        network: "world",
        aborted: "circle-off",
      }[log.status] || "help-hexagon";

    const line1 = document.createElement("div");
    line1.className = "agent-log-line1";

    const timeEl = document.createElement("span");
    timeEl.className = "agent-log-time";
    timeEl.textContent = timeStr;
    line1.appendChild(timeEl);

    const iconEl = document.createElement("span");
    iconEl.className = "agent-log-icon";
    iconEl.innerHTML = `<i class="ti ti-${statusIcon}"></i>`;
    line1.appendChild(iconEl);

    const provEl = document.createElement("span");
    provEl.className = "agent-log-provider";
    provEl.textContent = log.providerName || log.providerId || "?";
    provEl.title = log.providerName || log.providerId || "?";
    line1.appendChild(provEl);

    const statusEl = document.createElement("span");
    statusEl.className = "agent-log-status " + (log.status || "unknown");
    statusEl.textContent = log.status || "?";
    line1.appendChild(statusEl);

    if (log.latencyMs != null) {
      const latEl = document.createElement("span");
      latEl.className = "agent-log-latency";
      latEl.textContent =
        log.latencyMs < 1000
          ? log.latencyMs + "ms"
          : (log.latencyMs / 1000).toFixed(1) + "s";
      line1.appendChild(latEl);
    }

    el.appendChild(line1);

    const line2 = document.createElement("div");
    line2.className = "agent-log-line2";

    if (log.operation) {
      const opEl = document.createElement("span");
      opEl.className = "agent-log-op";
      opEl.textContent = log.operation;
      line2.appendChild(opEl);
      line2.appendChild(document.createTextNode(" · "));
    }

    if (log.model) {
      const mEl = document.createElement("span");
      mEl.className = "agent-log-model";
      mEl.textContent = log.model;
      line2.appendChild(mEl);
      line2.appendChild(document.createTextNode(" · "));
    }

    if (log.requestChars != null) {
      const sizeEl = document.createElement("span");
      sizeEl.className = "agent-log-size";
      const reqKb = (log.requestChars / 1024).toFixed(1);
      const respKb =
        log.responseChars != null ? (log.responseChars / 1024).toFixed(1) : "—";
      sizeEl.textContent = `${reqKb}KB → ${respKb}KB`;
      line2.appendChild(sizeEl);
    }

    if (log.errorMessage) {
      line2.appendChild(document.createTextNode(" · "));
      const errEl = document.createElement("span");
      errEl.className = "agent-log-error";
      errEl.textContent = log.errorMessage;
      line2.appendChild(errEl);
    }

    el.appendChild(line2);

    el.title = JSON.stringify(log, null, 2);
    listEl.appendChild(el);
  }
}

async function clearAILogsUI() {
  try {
    await window.ipcCall("ai-logs-clear");
    refreshAILogs();
  } catch {}
}

async function copyAILogs() {
  const btn = document.getElementById("agentLogsCopyBtn");
  try {
    const res = await window.ipcCall("ai-logs-get", { limit: 200 });
    if (!res.ok || !res.data) return;
    const text = JSON.stringify(res.data.logs, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    if (btn) {
      const orig = btn.textContent;
      btn.innerHTML = '<i class="ti ti-check"></i>';
      setTimeout(() => (btn.textContent = orig), 1200);
    }
  } catch {}
}

window.toggleAgentLogs = toggleAgentLogs;
window.clearAILogsUI = clearAILogsUI;
window.copyAILogs = copyAILogs;

// ============ Поллинг ============
setInterval(() => {
  if (document.hidden) return;
  if (busy) refreshProvidersStatus();
}, 1000);
setInterval(() => {
  if (document.hidden) return;
  if (!busy) refreshProvidersStatus();
}, 5000);
setTimeout(refreshProvidersStatus, 500);

setInterval(() => {
  if (document.hidden) return;
  if (busy && aiLogsOpen) refreshAILogs();
}, 2000);
setInterval(() => {
  if (document.hidden) return;
  if (!busy && aiLogsOpen) refreshAILogs();
}, 15000);

setTimeout(() => {
  applyAILogsOpen();
  if (aiLogsOpen) refreshAILogs();
}, 700);
