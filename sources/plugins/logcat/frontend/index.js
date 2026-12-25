// sources/plugins/logcat/frontend/index.js
// Плагин Logcat — UI-часть.
// Перенесено из sources/js/logcat.js + перенесена секция «Android»
// из ide-settings.js (рендер настроек adbPath + перезапуск ADB).
// Регистрирует плагин с settingsSections = [ { id: "android", render } ].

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
  if (logcatState.paused) parts.push('<i class="ti ti-player-pause"></i> Пауза');
  if (logcatState.running) parts.push("● Идёт поток");
  // innerHTML: часть «Пауза» содержит иконку. Все части — статический
  // текст и числа (данные пользователя сюда не попадают).
  el.innerHTML = parts.join(" · ");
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
  if (pauseBtn) pauseBtn.innerHTML = '<i class="ti ti-player-pause"></i> Пауза';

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
  if (btn) btn.innerHTML = logcatState.paused ? '<i class="ti ti-player-play"></i> Продолжить' : '<i class="ti ti-player-pause"></i> Пауза';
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

window.refreshLogcatDevices = refreshLogcatDevices;

// ─── Секция «Android» в Настройках IDE (перенесена из ide-settings.js) ───

function _logcatEscapeText(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderLogcatSettingsSection(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  const header = document.createElement("div");
  header.className = "ide-settings-header";
  header.innerHTML =
    "<h2>Android</h2>" +
    "<p>Настройки Android SDK и adb (используется в разделе Logcat)</p>";
  wrap.appendChild(header);

  const group = document.createElement("div");
  group.className = "ide-settings-group";

  const h = document.createElement("h3");
  h.textContent = "adb (Android Debug Bridge)";
  group.appendChild(h);

  const row = document.createElement("div");
  // Стековая раскладка: лейбл сверху, контролы снизу слева.
  row.className = "ide-settings-row ide-settings-row-stacked";

  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">Путь к adb</span>` +
    `<span class="ide-settings-row-hint">Полный путь к adb.exe / adb. ` +
    `Оставьте пустым для автопоиска: PATH, ANDROID_HOME, ANDROID_SDK_ROOT ` +
    `и стандартные пути Android SDK.</span>`;

  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "ide-settings-text-input";
  input.id = "ideAdbPath";
  input.placeholder =
    "C:\\Users\\<user>\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe";
  input.value = window.ideSettings.adbPath || "";
  input.onchange = () => {
    window.ideSettings.adbPath = input.value.trim();
    if (typeof saveIdeSettings === "function") saveIdeSettings();
  };

  const browseBtn = document.createElement("button");
  browseBtn.type = "button";
  browseBtn.className = "ide-settings-inline-btn";
  browseBtn.innerHTML = '<i class="ti ti-folder"></i> Обзор…';
  browseBtn.title = "Выбрать adb.exe / adb";
  browseBtn.onclick = async () => {
    try {
      const res = await window.ipcCall("pick-file");
      if (!res.ok) {
        const msg = String(res.data || "");
        if (/не выбран/i.test(msg)) return;
        showAlert("Ошибка: " + msg);
        return;
      }
      const p = String(res.data || "").trim();
      if (!p) return;
      input.value = p;
      window.ideSettings.adbPath = p;
      if (typeof saveIdeSettings === "function") saveIdeSettings();
      // Регистрируем путь, выбранный через диалог,
      // как доверенный для запуска adb. Backend принимает только пути
      // из доверенных каталогов или явно выбранные через диалог.
      try {
        await window.ipcCall("logcat-register-adb-path", { path: p });
      } catch (e) {
        console.warn("[logcat] register adb path:", e);
      }
    } catch (e) {
      showAlert("Ошибка: " + (e.message || e));
    }
  };

  const checkBtn = document.createElement("button");
  checkBtn.type = "button";
  checkBtn.className = "ide-settings-inline-btn";
  checkBtn.innerHTML = '<i class="ti ti-circle-check"></i> Проверить';
  checkBtn.title =
    "Проверить, что adb запускается, и показать список устройств";
  checkBtn.onclick = async () => {
    try {
      window.ideSettings.adbPath = input.value.trim();
      if (typeof saveIdeSettings === "function") saveIdeSettings();
      const res = await window.ipcCall("logcat-devices", {
        adbPath: window.ideSettings.adbPath,
      });
      if (!res.ok) {
        showAlert("adb не работает:\n\n" + String(res.data || ""), {
          type: "error",
          title: "Android adb",
        });
        return;
      }
      const devices = Array.isArray(res.data) ? res.data : [];
      let text = "adb работает.";
      text += `\n\nНайдено устройств: ${devices.length}`;
      if (devices.length) {
        text +=
          "\n" +
          devices
            .map(
              (d) =>
                `  • ${d.serial} — ${d.state}${d.model ? " (" + d.model + ")" : ""}`,
            )
            .join("\n");
      }
      showAlert(text, { type: "success", title: "Android adb" });
    } catch (e) {
      showAlert("Ошибка: " + (e.message || e), { type: "error" });
    }
  };

  const restartBtn = document.createElement("button");
  restartBtn.type = "button";
  restartBtn.className = "ide-settings-inline-btn";
  restartBtn.innerHTML = '<i class="ti ti-refresh"></i> Перезапустить ADB';
  restartBtn.title =
    "Выполнить adb kill-server и adb start-server — перезапуск ADB-сервера";
  restartBtn.onclick = async () => {
    try {
      window.ideSettings.adbPath = input.value.trim();
      if (typeof saveIdeSettings === "function") saveIdeSettings();

      restartBtn.disabled = true;
      restartBtn.textContent = "⏳ Перезапуск…";

      const res = await window.ipcCall("logcat-adb-restart", {
        adbPath: window.ideSettings.adbPath,
      });
      if (!res.ok) {
        showAlert(
          "Не удалось перезапустить ADB:\n\n" + String(res.data || ""),
          { type: "error", title: "Android adb" },
        );
        return;
      }
      const d = res.data || {};
      let text = "ADB-сервер перезапущен (kill-server + start-server).";
      if (d.version) text += `\n\nВерсия: ${d.version}`;
      if (d.devicesCount != null)
        text += `\nУстройств найдено: ${d.devicesCount}`;
      showAlert(text, { type: "success", title: "Android adb" });

      if (typeof refreshLogcatDevices === "function") {
        try {
          await refreshLogcatDevices();
        } catch {}
      }
    } catch (e) {
      showAlert("Ошибка: " + (e.message || e), { type: "error" });
    } finally {
      restartBtn.disabled = false;
      restartBtn.innerHTML = '<i class="ti ti-refresh"></i> Перезапустить ADB';
    }
  };

  right.appendChild(input);
  right.appendChild(browseBtn);
  right.appendChild(checkBtn);
  right.appendChild(restartBtn);
  row.appendChild(left);
  row.appendChild(right);
  group.appendChild(row);

  wrap.appendChild(group);
  root.appendChild(wrap);
}

// ─── Self-init на загрузке скрипта ───
// Guard от повторной загрузки entry при reloadPlugin: слушатели элементов
// секции не должны навешиваться дважды (DOM секции переживает перезагрузку).
if (!window.__logcatInited) {
  window.__logcatInited = true;
  try {
    initLogcat();
  } catch (e) {
    console.warn("[logcat] init failed:", e);
  }
}

// ─── Регистрация плагина ───
if (window.AICH && window.AICH.plugins) {
  window.AICH.plugins.register("logcat", {
    progressPhases: ["logcat-output"],
    onProgress(_phase, id, msg) {
      if (typeof window._onLogcatOutput === "function") {
        try {
          window._onLogcatOutput(id, msg);
        } catch {}
      }
    },
    async onActivate() {
      try {
        await refreshLogcatDevices();
      } catch {}
    },
    paletteCommands: [
      {
        label: '<i class="ti ti-report-analytics"></i> Logcat',
        action: () => {
          if (typeof window.switchSection === "function") {
            window.switchSection("logcat");
          }
        },
      },
    ],
    settingsSections: [
      {
        id: "android",
        icon: '<i class="ti ti-device-mobile"></i>',
        label: "Android",
        render: renderLogcatSettingsSection,
      },
    ],
  });
}
