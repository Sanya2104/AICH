// sources/js/logcat.js
// Logcat: UI-часть. Кольцевой буфер, фильтры, батчинг рендера,
// пауза, автоскролл, устройства через adb.

const LOGCAT_BUFFER_MAX = 5000;
const LOGCAT_RENDER_MAX = 1500;
const LOGCAT_BATCH_MS = 100;

const LOGCAT_LEVEL_ORDER = { V: 0, D: 1, I: 2, W: 3, E: 4, F: 5, A: 6 };

let logcatState = {
  running: false,
  paused: false,
  autoScroll: true,
  minLevel: "I",
  tagFilter: "",
  textFilter: "",
};

let logcatBuffer = [];
let logcatNextId = 1;
let logcatLastRenderedId = 0;
let logcatPendingLines = [];
let logcatRenderTimer = null;
let logcatRunId = null;
let logcatShown = 0;

const LOGCAT_LINE_RE =
  /^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*:\s?(.*)$/;

function logcatEscape(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function logcatParseLine(line) {
  const m = line.match(LOGCAT_LINE_RE);
  if (m) {
    return {
      ts: m[1],
      pid: m[2],
      tid: m[3],
      level: m[4],
      tag: m[5],
      msg: m[6],
      raw: line,
    };
  }
  return {
    ts: "",
    pid: "",
    tid: "",
    level: "V",
    tag: "",
    msg: line,
    raw: line,
  };
}

function logcatPassesFilters(entry) {
  if (!entry) return false;
  const minLvl = LOGCAT_LEVEL_ORDER[logcatState.minLevel] ?? 0;
  const lvl = LOGCAT_LEVEL_ORDER[entry.level] ?? 0;
  if (lvl < minLvl) return false;
  if (logcatState.tagFilter) {
    if (!entry.tag.toLowerCase().includes(logcatState.tagFilter.toLowerCase()))
      return false;
  }
  if (logcatState.textFilter) {
    if (!entry.msg.toLowerCase().includes(logcatState.textFilter.toLowerCase()))
      return false;
  }
  return true;
}

function logcatBuildHtml(entry) {
  const lvl = entry.level || "V";
  return (
    `<div class="logcat-line logcat-level-${lvl}">` +
    `<span class="lc-ts">${logcatEscape(entry.ts)}</span>` +
    `<span class="lc-pid">${logcatEscape(entry.pid)}</span>` +
    `<span class="lc-tid">${logcatEscape(entry.tid)}</span>` +
    `<span class="lc-lvl">${logcatEscape(lvl)}</span>` +
    `<span class="lc-tag">${logcatEscape(entry.tag)}</span>` +
    `<span class="lc-msg">${logcatEscape(entry.msg)}</span>` +
    `</div>`
  );
}

function logcatUpdateStatus() {
  const el = document.getElementById("logcatStatus");
  if (!el) return;
  const parts = [];
  parts.push(`Всего: ${logcatBuffer.length}`);
  parts.push(`Показано: ${logcatShown}`);
  if (logcatState.paused) parts.push("⏸ Пауза");
  if (logcatState.running) parts.push("● Идёт поток");
  el.textContent = parts.join(" · ");
}

function logcatRenderAll() {
  const out = document.getElementById("logcatOutput");
  if (!out) return;
  const filtered = [];
  for (const entry of logcatBuffer) {
    if (logcatPassesFilters(entry)) filtered.push(entry);
  }
  const slice = filtered.slice(-LOGCAT_RENDER_MAX);
  out.innerHTML = slice.map(logcatBuildHtml).join("");
  logcatShown = slice.length;
  logcatLastRenderedId = logcatBuffer.length
    ? logcatBuffer[logcatBuffer.length - 1]._id
    : 0;
  logcatUpdateStatus();
  if (logcatState.autoScroll) out.scrollTop = out.scrollHeight;
}

function logcatRenderNew() {
  const out = document.getElementById("logcatOutput");
  if (!out) return;
  if (logcatState.paused) return;

  const total = logcatBuffer.length;
  if (logcatLastRenderedId === 0 && total > 0) {
    logcatRenderAll();
    return;
  }

  let html = "";
  let lastId = logcatLastRenderedId;
  for (let i = 0; i < total; i++) {
    const entry = logcatBuffer[i];
    if (entry._id <= logcatLastRenderedId) continue;
    if (logcatPassesFilters(entry)) html += logcatBuildHtml(entry);
    lastId = entry._id;
  }
  logcatLastRenderedId = lastId;

  if (html) {
    out.insertAdjacentHTML("beforeend", html);
    while (out.children.length > LOGCAT_RENDER_MAX) {
      out.removeChild(out.firstChild);
    }
    logcatShown = out.children.length;
    if (logcatState.autoScroll) out.scrollTop = out.scrollHeight;
  }
  logcatUpdateStatus();
}

function logcatFlushPending() {
  if (logcatRenderTimer) {
    clearTimeout(logcatRenderTimer);
    logcatRenderTimer = null;
  }
  if (!logcatPendingLines.length) return;

  for (const line of logcatPendingLines) {
    const parsed = logcatParseLine(line);
    parsed._id = logcatNextId++;
    logcatBuffer.push(parsed);
  }
  logcatPendingLines = [];
  if (logcatBuffer.length > LOGCAT_BUFFER_MAX) {
    logcatBuffer.splice(0, logcatBuffer.length - LOGCAT_BUFFER_MAX);
  }
  logcatRenderNew();
}

function logcatOnOutputChunk(text) {
  const lines = String(text ?? "").split("\n");
  for (const l of lines) {
    if (l.length > 0) logcatPendingLines.push(l);
  }
  if (!logcatRenderTimer) {
    logcatRenderTimer = setTimeout(logcatFlushPending, LOGCAT_BATCH_MS);
  }
}

function logcatUpdateControls() {
  const startBtn = document.getElementById("logcatStartBtn");
  const stopBtn = document.getElementById("logcatStopBtn");
  const deviceRoot = document.getElementById("logcatDeviceSelect");
  const refreshBtn = document.getElementById("logcatRefreshBtn");
  const hasDevice = !!(deviceRoot && deviceRoot.dataset.value);
  if (startBtn) startBtn.disabled = logcatState.running || !hasDevice;
  if (stopBtn) stopBtn.disabled = !logcatState.running;
  if (refreshBtn) refreshBtn.disabled = logcatState.running;

  if (deviceRoot) {
    const btn = deviceRoot.querySelector(".dd-btn");
    if (btn) btn.disabled = logcatState.running;
  }
}

function logcatShowError(msg) {
  const out = document.getElementById("logcatOutput");
  if (!out) return;
  const div = document.createElement("div");
  div.className = "logcat-empty logcat-error";
  div.textContent = "⚠ " + msg;
  out.appendChild(div);
}

// ─── Кастомные дропдауны ───

function setupLogcatDropdown(rootId, onSelect) {
  const root = document.getElementById(rootId);
  if (!root) return;
  if (root.dataset.ddInit === "1") return;
  root.dataset.ddInit = "1";

  const btn = root.querySelector(".dd-btn");
  const menu = root.querySelector(".dd-menu");
  if (!btn || !menu) return;

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (btn.disabled) return;
    const open = menu.classList.toggle("open");
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });

  menu.addEventListener("click", (e) => {
    const item = e.target.closest(".dd-item");
    if (!item) return;
    e.stopPropagation();
    if (btn.disabled) return;

    const value = item.dataset.value;
    root.dataset.value = value;
    const labelEl = btn.querySelector(".dd-label");
    if (labelEl) {
      labelEl.textContent = item.dataset.label || item.textContent;
    }
    menu.querySelectorAll(".dd-item").forEach((it) => {
      it.classList.toggle("selected", it === item);
    });
    menu.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");

    if (typeof onSelect === "function") onSelect(value, item);
  });
}

function rebuildLogcatDeviceMenu(devices, selectedSerial, error) {
  const root = document.getElementById("logcatDeviceSelect");
  if (!root) return;
  const btn = root.querySelector(".dd-btn");
  const menu = root.querySelector(".dd-menu");
  const labelEl = btn ? btn.querySelector(".dd-label") : null;

  menu.innerHTML = "";

  if (error) {
    root.dataset.value = "";
    const short = error.short || error.full || "adb недоступен";
    const full = error.full || short;
    if (labelEl) labelEl.textContent = short;
    if (btn) btn.title = full;
    const item = document.createElement("button");
    item.type = "button";
    item.className = "dd-item";
    item.disabled = true;
    item.textContent = short;
    item.title = full;
    menu.appendChild(item);
    logcatUpdateControls();
    return;
  }

  if (btn) btn.title = "Устройство";

  if (!devices || !devices.length) {
    root.dataset.value = "";
    if (labelEl) labelEl.textContent = "Нет устройств";
    const item = document.createElement("button");
    item.type = "button";
    item.className = "dd-item";
    item.disabled = true;
    item.textContent = "Нет устройств (подключите Android или эмулятор)";
    menu.appendChild(item);
    logcatUpdateControls();
    return;
  }

  let chosen = "";
  if (selectedSerial && devices.some((d) => d.serial === selectedSerial)) {
    chosen = selectedSerial;
  } else if (devices.length === 1 && devices[0].state === "device") {
    chosen = devices[0].serial;
  }

  for (const d of devices) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "dd-item";
    item.dataset.value = d.serial;
    const model = d.model ? ` (${d.model})` : "";
    const stateLabel = d.state === "device" ? "" : ` [${d.state}]`;
    const text = `${d.serial}${model}${stateLabel}`;
    item.textContent = text;
    item.dataset.label = text;
    if (d.serial === chosen) item.classList.add("selected");
    menu.appendChild(item);
  }

  root.dataset.value = chosen;
  if (labelEl) {
    if (chosen) {
      const d = devices.find((x) => x.serial === chosen);
      const model = d && d.model ? ` (${d.model})` : "";
      labelEl.textContent = chosen + model;
    } else {
      labelEl.textContent = "Выберите устройство";
    }
  }

  logcatUpdateControls();
}

async function refreshLogcatDevices() {
  const root = document.getElementById("logcatDeviceSelect");
  if (!root) return;
  if (logcatState.running) return;

  const btn = root.querySelector(".dd-btn");
  const labelEl = btn ? btn.querySelector(".dd-label") : null;
  const prevValue = root.dataset.value || "";
  if (labelEl) labelEl.textContent = "Поиск устройств…";
  logcatUpdateControls();

  const adbPath = (window.ideSettings && window.ideSettings.adbPath) || "";

  try {
    const res = await window.ipcCall("logcat-devices", { adbPath });
    if (!res.ok) {
      const full = String(res.data || "adb недоступен");
      const short = /adb не найден/i.test(full)
        ? "adb не найден — Настройки → Android"
        : full.split("\n")[0].slice(0, 80);
      rebuildLogcatDeviceMenu(null, prevValue, { full, short });
      return;
    }
    const devices = Array.isArray(res.data) ? res.data : [];
    rebuildLogcatDeviceMenu(devices, prevValue, null);
  } catch (e) {
    const full = "Ошибка: " + (e.message || e);
    rebuildLogcatDeviceMenu(null, prevValue, {
      full,
      short: full.slice(0, 80),
    });
  }
}

async function startLogcat() {
  if (logcatState.running) return;
  const deviceRoot = document.getElementById("logcatDeviceSelect");
  const serial = deviceRoot ? deviceRoot.dataset.value : "";
  if (!serial) {
    showAlert("Выберите устройство или обновите список.");
    return;
  }

  const out = document.getElementById("logcatOutput");
  if (out) out.innerHTML = "";
  logcatBuffer = [];
  logcatPendingLines = [];
  logcatNextId = 1;
  logcatLastRenderedId = 0;
  logcatShown = 0;

  const runId = "lc_" + Date.now();
  logcatRunId = runId;
  logcatState.running = true;
  logcatState.paused = false;
  logcatUpdateControls();
  logcatUpdateStatus();
  const pauseBtn = document.getElementById("logcatPauseBtn");
  if (pauseBtn) pauseBtn.textContent = "⏸ Пауза";

  window._onLogcatOutput = (id, text) => {
    if (logcatRunId !== runId) return;
    logcatOnOutputChunk(text);
  };

  const adbPath = (window.ideSettings && window.ideSettings.adbPath) || "";

  try {
    const res = await window.ipcCall("logcat-run", { serial, adbPath });
    if (!res.ok) {
      logcatShowError(String(res.data || ""));
    }
  } catch (e) {
    logcatShowError(String(e.message || e));
  } finally {
    logcatFlushPending();
    logcatState.running = false;
    logcatRunId = null;
    window._onLogcatOutput = null;
    logcatUpdateControls();
    logcatUpdateStatus();
  }
}

function stopLogcat() {
  if (!logcatState.running) return;
  window.ipcCall("logcat-stop").catch(() => {});
}

function toggleLogcatPause() {
  logcatState.paused = !logcatState.paused;
  const btn = document.getElementById("logcatPauseBtn");
  if (btn) btn.textContent = logcatState.paused ? "▶ Продолжить" : "⏸ Пауза";
  if (!logcatState.paused) logcatRenderAll();
  logcatUpdateStatus();
}

function clearLogcat() {
  logcatBuffer = [];
  logcatPendingLines = [];
  logcatNextId = 1;
  logcatLastRenderedId = 0;
  logcatShown = 0;
  const out = document.getElementById("logcatOutput");
  if (out) out.innerHTML = "";
  logcatUpdateStatus();
}

function initLogcat() {
  const levelRoot = document.getElementById("logcatMinLevel");
  if (levelRoot) {
    logcatState.minLevel = levelRoot.dataset.value || "I";
  }

  setupLogcatDropdown("logcatMinLevel", (value) => {
    logcatState.minLevel = value;
    logcatRenderAll();
  });

  setupLogcatDropdown("logcatDeviceSelect", () => {
    logcatUpdateControls();
  });

  const tagInput = document.getElementById("logcatTagFilter");
  if (tagInput) {
    tagInput.addEventListener("input", () => {
      logcatState.tagFilter = tagInput.value.trim();
      logcatRenderAll();
    });
  }

  const textInput = document.getElementById("logcatTextFilter");
  if (textInput) {
    textInput.addEventListener("input", () => {
      logcatState.textFilter = textInput.value.trim();
      logcatRenderAll();
    });
  }

  const startBtn = document.getElementById("logcatStartBtn");
  if (startBtn) startBtn.addEventListener("click", startLogcat);

  const stopBtn = document.getElementById("logcatStopBtn");
  if (stopBtn) stopBtn.addEventListener("click", stopLogcat);

  const pauseBtn = document.getElementById("logcatPauseBtn");
  if (pauseBtn) pauseBtn.addEventListener("click", toggleLogcatPause);

  const clearBtn = document.getElementById("logcatClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", clearLogcat);

  const refreshBtn = document.getElementById("logcatRefreshBtn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      refreshLogcatDevices().catch(() => {});
    });
  }

  const out = document.getElementById("logcatOutput");
  if (out) {
    out.addEventListener("scroll", () => {
      const atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 30;
      logcatState.autoScroll = atBottom;
    });
  }

  logcatUpdateControls();
  logcatUpdateStatus();
}

window.initLogcat = initLogcat;
window.refreshLogcatDevices = refreshLogcatDevices;
