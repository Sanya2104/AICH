// sources/js/core-helpers.js
// Хелперы ядра: работа с моделью/режимом агента, состояние редактора,
// бейджи в дереве, XML-escape, звук.

// ============ Модель / провайдер / режим ============

function getModelSelect() {
  return document.getElementById("modelSelect");
}

function getModel() {
  const el = getModelSelect();
  return (el && el.dataset.model) || "auto";
}

function setModel(value) {
  const el = getModelSelect();
  if (!el || !value) return;
  el.dataset.model = value;
  applyModelUI();
  if (typeof saveState === "function") saveState();
}

function applyModelUI() {
  const el = getModelSelect();
  if (!el) return;
  const value = getModel();
  const label = el.querySelector(".dd-label");
  el.querySelectorAll(".dd-item").forEach((item) => {
    const sel = item.dataset.value === value;
    item.classList.toggle("selected", sel);
    if (sel && label) label.textContent = item.dataset.base || item.textContent;
  });
}

function getPreferredProvider() {
  const v = getModel();
  if (v === "auto") return null;
  const arr = window.ideSettings?.disabledProviders;
  if (Array.isArray(arr) && arr.includes(v)) return null;
  return v;
}

function getThinking() {
  return thinkingEnabled;
}
function getAgentMode() {
  return agentMode;
}
function getAutoApprove() {
  return agentMode === "auto";
}
function isAgentReadOnly() {
  return agentMode === "read";
}
function isAgentEnabled() {
  return agentMode !== "off";
}

function setAgentMode(mode) {
  if (!["off", "read", "ask", "auto"].includes(mode)) return;
  agentMode = mode;
  if (typeof updateAgentModeUI === "function") updateAgentModeUI();
  if (typeof updateChatAttachChip === "function") updateChatAttachChip();
}

const AGENT_MODE_LABELS = {
  off: "🤖 Агент выключен",
  read: "👓 Только чтение",
  ask: "✅ Запрашивать",
  auto: "⚡ Без подтверждений",
};

function updateAgentModeUI() {
  if (agentModeSelectEl) {
    agentModeSelectEl.dataset.mode = agentMode;
    const label = agentModeSelectEl.querySelector(".dd-label");
    if (label) label.textContent = AGENT_MODE_LABELS[agentMode] || agentMode;
    agentModeSelectEl.querySelectorAll(".dd-item").forEach((item) => {
      item.classList.toggle("selected", item.dataset.value === agentMode);
    });
  }
  if (thinkToggleBtn) {
    thinkToggleBtn.classList.toggle("active", thinkingEnabled);
    thinkToggleBtn.setAttribute(
      "aria-pressed",
      thinkingEnabled ? "true" : "false",
    );
  }
}

function getAgentHardLimit() {
  const el = document.getElementById("agentMaxSteps");
  if (el) {
    const val = parseInt(el.value, 10);
    if (Number.isFinite(val) && val >= 5) {
      return Math.min(val, AGENT_HARD_LIMIT_MAX);
    }
  }
  const saved = Number(window.ideSettings && window.ideSettings.agentMaxSteps);
  if (Number.isFinite(saved) && saved >= 5) {
    return Math.min(saved, AGENT_HARD_LIMIT_MAX);
  }
  return AGENT_HARD_LIMIT_DEFAULT;
}

// Все конфиги настраиваемых моделей (словарь по configurable.key).
// Пустой объект, если ничего не настроено.
function getProviderConfigs() {
  const s = window.ideSettings || {};
  const cfgs = s.providerConfigs;
  if (!cfgs || typeof cfgs !== "object") return {};
  return cfgs;
}

// Проверка «модель готова к использованию» для configurable-модели:
// все required-поля заполнены. Использует список providers-list,
// загруженный при boot (window.AICH.aiProviders).
function isConfigurableReady(cfgKey) {
  const list = window.AICH?.aiProviders || [];
  const entry = list.find((p) => p.configurable?.key === cfgKey);
  if (!entry) return false;
  const cfg = getProviderConfigs()[cfgKey] || {};
  const fields = entry.configurable.fields || [];
  return fields.every(
    (f) => !f.required || String(cfg[f.name] || "").trim().length > 0,
  );
}

// Собирает общий payload для AI-вызовов (ask-ai, analyze-project,
// analyze-project-full, agent-step, summarize-chat).
// Возвращает 4 общих поля. Специфичные (prompt, root, messages, …)
// передаются через extra и переопределяют базу.
function buildAIPayload(extra = {}) {
  const allConfigs = getProviderConfigs();
  // Фильтруем: оставляем только готовые к использованию конфигурации
  const activeConfigs = {};
  Object.keys(allConfigs).forEach((key) => {
    if (isConfigurableReady(key)) {
      activeConfigs[key] = allConfigs[key];
    }
  });
  return {
    disabledProviders: Utils.getDisabledProvidersArray(),
    providerConfigs: activeConfigs,
    preferredProvider: getPreferredProvider(),
    thinking: getThinking(),
    ...extra,
  };
}

// ============ Редактор / вкладки ============

function getExt(p) {
  const i = p.lastIndexOf(".");
  return i >= 0 ? p.slice(i).toLowerCase() : "";
}

function getActiveFile() {
  return activeTabIndex >= 0 ? openTabs[activeTabIndex]?.path || "" : "";
}

function getActiveTab() {
  return activeTabIndex >= 0 ? openTabs[activeTabIndex] : null;
}

function isDirty() {
  const t = getActiveTab();
  return t ? t.isDirty : false;
}

// Бейджи в дереве. Сначала — плагинные (языковые плагины регистрируют свои
// расширения через AICH.plugins.addFileBadge). Потом — встроенные.
function badgeFor(p) {
  const ext = getExt(p);
  if (ext && window.AICH?.plugins?.getFileBadge) {
    const custom = window.AICH.plugins.getFileBadge(ext);
    if (custom) return custom;
  }
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs")
    return { cls: "js", label: "JS" };
  if (ext === ".ts") return { cls: "ts", label: "TS" };
  if (ext === ".tsx" || ext === ".jsx")
    return { cls: "ts", label: ext === ".jsx" ? "JX" : "TX" };
  if (ext === ".py") return { cls: "py", label: "PY" };
  if (ext === ".java") return { cls: "java", label: "J" };
  if (ext === ".json") return { cls: "json", label: "{}" };
  if (ext) return { cls: "other", label: ext.slice(1, 3).toUpperCase() };
  return { cls: "other", label: "·" };
}

// ============ XML-escape ============
// Используются в xml-render (плагин xml-preview) и в других местах.

function xmlEscapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function xmlEscapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ============ Звук ============

function playNotificationSound() {
  const cfg = window.ideSettings || {};
  if (cfg.soundEnabled === false) return;
  const volume =
    typeof cfg.soundVolume === "number"
      ? Math.max(0, Math.min(1, cfg.soundVolume))
      : 0.08;
  if (volume <= 0) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {}
}
