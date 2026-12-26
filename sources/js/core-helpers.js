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

// ═══ Уровень размышления (как «Средний ▾» в KodaCode) ═══
// low / medium / high — определяет, насколько модель «думает» перед
// действием. Маппится на thinking-флаг и (опц.) на параметры модели.
const REASONING_LEVELS = ["low", "medium", "high"];
const REASONING_LABELS = { low: "Низкий", medium: "Средний", high: "Высокий" };

function getReasoningLevel() {
  return reasoningLevel;
}
function setReasoningLevel(level) {
  if (!REASONING_LEVELS.includes(level)) return;
  reasoningLevel = level;
  // thinkingEnabled — производный от уровня (low = выключено).
  thinkingEnabled = level !== "low";
  if (typeof updateReasoningUI === "function") updateReasoningUI();
}

function getThinking() {
  return thinkingEnabled;
}

// ═══ Модель доступа (как в DSH/KodaCode) ═══
// Защита области (path validation) и blocklist команд — на бэкенде
// (agent-tools.js), не в UI. Здесь только UI-переключатели.
//   accessMode: "full" | "sandbox" | "read" — полный / рабочая среда / чтение.
//   autoApproveEnabled — «Без подтверждений» (не спрашивать write/shell).
//     Задаётся один раз при выборе режима доступа (диалог в UI), а не
//     отдельной кнопкой в тулбаре.
function getAccessMode() {
  return accessMode;
}
// Смена режима доступа. Для «Полный доступ» / «В рабочей среде» UI
// должен спросить «с подтверждением или авто» (см. обработчик дропдауна
// в shortcuts.js — там показывается showConfirm). Здесь только применяем.
function setAccessMode(mode, autoApprove) {
  if (mode !== "full" && mode !== "sandbox" && mode !== "read") return;
  accessMode = mode;
  // Для read/auto-режимов подтверждение не спрашиваем (read — не меняет,
  // full/sandbox — спрашиваем в UI через showConfirm до вызова этой функции).
  if (typeof autoApprove === "boolean") {
    autoApproveEnabled = autoApprove;
  }
  if (typeof updateAccessUI === "function") updateAccessUI();
}
function getReadOnly() {
  return accessMode === "read";
}
function getAutoApprove() {
  return !!autoApproveEnabled;
}
function setAutoApprove(on) {
  autoApproveEnabled = !!on;
}
function isAgentReadOnly() {
  return accessMode === "read";
}
// «В рабочей среде» (sandbox): агент работает только внутри открытого
// проекта (currentRoot), не трогает внешние файлы.
function isAgentSandbox() {
  return accessMode === "sandbox";
}
// Агент всегда «включён» (режим «выключен» убран как legacy).
function isAgentEnabled() {
  return true;
}
// Обратная совместимость: старый getAgentMode()/setAgentMode().
function getAgentMode() {
  return accessMode;
}
function setAgentMode(mode) {
  if (mode === "read") accessMode = "read";
  else if (mode === "sandbox") accessMode = "sandbox";
  else accessMode = "full";
  if (typeof updateAccessUI === "function") updateAccessUI();
}

// UI: дропдаун «Доступ» (accessSelect) + дропдаун «Размышление»
// (reasoningSelect). Флаг «Без подтверждений» задаётся при выборе режима
// доступа (диалог в UI), отдельной кнопки в тулбаре нет.
function updateAccessUI() {
  const sel = document.getElementById("accessSelect");
  if (sel) {
    sel.dataset.mode = accessMode;
    const icon =
      accessMode === "read" ? "eye" : accessMode === "sandbox" ? "folder" : "shield";
    const text =
      accessMode === "read"
        ? "Только чтение"
        : accessMode === "sandbox"
          ? "В рабочей среде"
          : "Полный доступ";
    const iconEl = sel.querySelector(".dd-icon");
    if (iconEl) iconEl.innerHTML = `<i class="ti ti-${icon}"></i>`;
    const label = sel.querySelector(".dd-label");
    if (label) label.textContent = text;
    sel.querySelectorAll(".dd-item").forEach((item) => {
      item.classList.toggle("selected", item.dataset.value === accessMode);
    });
  }
}
function updateReasoningUI() {
  const sel = document.getElementById("reasoningSelect");
  if (sel) {
    sel.dataset.level = reasoningLevel;
    const label = sel.querySelector(".dd-label");
    if (label) label.textContent = REASONING_LABELS[reasoningLevel] || "Средний";
    sel.querySelectorAll(".dd-item").forEach((item) => {
      item.classList.toggle("selected", item.dataset.value === reasoningLevel);
    });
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

// Расчёт тайм-аута по режиму запроса (общий для runChatRequest и
// regenerateMessage). Полный анализ идёт минутами: жёсткий 60-сек
// таймер убивал его раньше.
function getModeTimeoutMs(mode) {
  if (mode === "analyze-project-full") return 1_800_000; // 30 мин — до десятков батчей
  if (mode === "analyze-project") return 300_000; // 5 мин
  return 120_000; // ask / regenerate
}

// История для AI-запросов: последние 20 сообщений И не более
// MAX_HISTORY_CHARS символов суммарно (иначе длинные сессии с файлами/
// кодом упирались в лимиты провайдеров — «Все AI-провайдеры недоступны»).
// ВАЖНО: резем по границе turn-групп (предыдущее — user), чтобы не
// осиротить agent-action блоки (стартовали бы с чужого TOOL_RESULT).
function buildHistoryMessages() {
  const MAX_HISTORY_MESSAGES = 20;
  const MAX_HISTORY_CHARS = 60_000;
  // Хвостовой срез по символьному бюджету: старые сообщения дропаются
  // первыми. Условие «chars > MAX && i > baseStart» — иначе на первом же
  // сообщении (chars ещё 0) условие не выполнялось и cut оставался length.
  // ВАЖНО: cut по умолчанию = baseStart (а НЕ length): если бюджет НЕ
  // превышен, в запрос уходит вся история от baseStart. Прежний дефолт
  // length давал slice(length) = ПУСТОЙ срез для любого чата короче
  // 60К символов — ИИ не видел ни истории, ни summary после сжатия.
  // baseStart ОБЯЗАН быть объявлен и инициализирован ДО cut (TDZ:
  // let-переменная в инициализаторе cut без этого — ReferenceError).
  const baseStart = Math.max(0, chatHistory.length - MAX_HISTORY_MESSAGES);
  let chars = 0;
  let cut = baseStart;
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const len = String(chatHistory[i]?.content || "").length;
    if (chars > MAX_HISTORY_CHARS && i > baseStart) {
      cut = i + 1;
      break;
    }
    chars += len;
  }
  let histStart = Math.max(baseStart, cut);
  while (
    histStart > 0 &&
    chatHistory[histStart] &&
    chatHistory[histStart].role !== "user"
  ) {
    histStart--;
  }
  const limitedHistory = chatHistory.slice(histStart);
  return limitedHistory
    .filter((m) => m && m.role && !m.isPending)
    .map((m) => ({
      role: m.role,
      content: m.content || "",
      timestamp: m.timestamp,
    }));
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

// Бейджи в дереве. Сначала — special-case по ИМЕНИ файла (плагин
// file-icons: package.json, package-lock.json, LICENSE, README.md…),
// потом плагинные по расширению (addFileBadge), потом встроенные.
function badgeFor(p) {
  const ext = getExt(p);
  // Special-case по имени файла (basename, lower) — перебивает расширение.
  if (window.AICH?.plugins?.getFileIconByName) {
    const base = String(p).split("/").pop().toLowerCase();
    const byName = window.AICH.plugins.getFileIconByName(base);
    if (byName) return { cls: "icon", label: "", icon: byName };
  }
  if (ext && window.AICH?.plugins?.getFileBadge) {
    const custom = window.AICH.plugins.getFileBadge(ext);
    if (custom)
      return { cls: custom.cls, label: custom.label, icon: custom.icon || "" };
    // Хук «иконка по умолчанию» (плагин file-icons): для неизвестных
    // расширений, не зарегистрированных через addFileBadge.
    if (window.AICH.plugins.getFileIconFallback) {
      const fb = window.AICH.plugins.getFileIconFallback(ext);
      if (fb) return { cls: "icon", label: "", icon: fb };
    }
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

// ─── Экспорты ───
window.getThinking = getThinking;
window.getReasoningLevel = getReasoningLevel;
window.setReasoningLevel = setReasoningLevel;
window.updateReasoningUI = updateReasoningUI;
window.getAccessMode = getAccessMode;
window.setAccessMode = setAccessMode;
window.getReadOnly = getReadOnly;
window.isAgentSandbox = isAgentSandbox;
window.updateAccessUI = updateAccessUI;
window.getAgentMode = getAgentMode;
window.getAutoApprove = getAutoApprove;
window.setAutoApprove = setAutoApprove;
window.isAgentReadOnly = isAgentReadOnly;
window.isAgentEnabled = isAgentEnabled;
window.setAgentMode = setAgentMode;
