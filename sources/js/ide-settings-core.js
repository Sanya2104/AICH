// sources/js/ide-settings-core.js
// Ядро настроек IDE: константы, load/save/apply, getDisabledProviders,
// applyProviderVisibility, applyEditorSettingsToCM.
// UI (меню, формы, карточки тем, плагинные секции) — в ide-settings-ui.js.

const IDE_SETTINGS_KEY = "aich.ideSettings.v1";

const DEFAULT_IDE_SETTINGS = {
  theme: "system",
  soundEnabled: true,
  soundVolume: 0.08,
  autosaveOnBlur: false,
  confirmOnClose: true,
  editorFontSize: 13,
  editorTabSize: 2,
  editorWordWrap: false,
  editorLineNumbers: true,
  editorRememberScroll: true,
  agentMaxSteps: 40,
  showReasoning: true,
  disabledProviders: [],
  providerConfigs: {},
  disabledPlugins: ["file-icons"],
  adbPath: "",
};

window.ideSettings = { ...DEFAULT_IDE_SETTINGS };

function loadIdeSettings() {
  try {
    const raw = localStorage.getItem(IDE_SETTINGS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (
        parsed.freeLlmApiEnabled !== undefined ||
        parsed.freeLlmApiBaseUrl !== undefined ||
        parsed.freeLlmApiKey !== undefined
      ) {
        if (
          !parsed.providerConfigs ||
          typeof parsed.providerConfigs !== "object"
        ) {
          parsed.providerConfigs = {};
        }
        if (!parsed.providerConfigs.freellmapi) {
          parsed.providerConfigs.freellmapi = {
            baseUrl: parsed.freeLlmApiBaseUrl || "",
            apiKey: parsed.freeLlmApiKey || "",
            model: "",
          };
        }
        if (parsed.freeLlmApiEnabled === false) {
          const list = Array.isArray(parsed.disabledProviders)
            ? parsed.disabledProviders.slice()
            : [];
          if (!list.includes("freellmapi")) list.push("freellmapi");
          parsed.disabledProviders = list;
        }
        delete parsed.freeLlmApiEnabled;
        delete parsed.freeLlmApiBaseUrl;
        delete parsed.freeLlmApiKey;
      }
      window.ideSettings = { ...DEFAULT_IDE_SETTINGS, ...parsed };
    }
  } catch (e) {
    console.warn("loadIdeSettings:", e);
  }
  if (!Array.isArray(window.ideSettings.disabledProviders)) {
    window.ideSettings.disabledProviders = [];
  }
  if (!Array.isArray(window.ideSettings.disabledPlugins)) {
    window.ideSettings.disabledPlugins = [];
  }
  if (
    !window.ideSettings.providerConfigs ||
    typeof window.ideSettings.providerConfigs !== "object"
  ) {
    window.ideSettings.providerConfigs = {};
  }
  window.ideSettings.showReasoning = true;
  const validThemes = ["dark", "light", "system"];
  if (!validThemes.includes(window.ideSettings.theme)) {
    window.ideSettings.theme = "system";
  }
  if (typeof window.ideSettings.adbPath !== "string") {
    window.ideSettings.adbPath = "";
  }
  const el = document.getElementById("agentMaxSteps");
  if (el && window.ideSettings.agentMaxSteps) {
    el.value = String(window.ideSettings.agentMaxSteps);
  }
  if (typeof applyTheme === "function") applyTheme();
}

function saveIdeSettings() {
  try {
    localStorage.setItem(IDE_SETTINGS_KEY, JSON.stringify(window.ideSettings));
  } catch (e) {
    console.warn("saveIdeSettings:", e);
  }
}

function getDisabledProviders() {
  const arr = window.ideSettings?.disabledProviders;
  return new Set(Array.isArray(arr) ? arr : []);
}

function getDisabledProvidersArray() {
  return Utils.getDisabledProvidersArray();
}

function applyProviderVisibility() {
  const ms = getModelSelect();
  if (!ms) return;
  const disabled = getDisabledProviders();

  for (const item of ms.querySelectorAll(".dd-item")) {
    const v = item.dataset.value;
    if (v === "auto") continue;
    const cfgKey = item.dataset.configurable;

    // Configurable-модель: если не готова (required-поля пусты) — скрываем
    // полностью: пользователь не может её выбрать, пока не настроит.
    if (cfgKey && !isConfigurableReady(cfgKey)) {
      item.style.display = "none";
      item.classList.add("disabled");
      continue;
    }

    // Обычная модель (или готовая configurable): видна всегда. Если
    // выключена в настройках — серым, некликабельна (pointer-events: none
    // через CSS).
    item.style.display = "";
    item.classList.toggle("disabled", disabled.has(v));
  }

  // Если текущая выбранная модель стала disabled или скрыта — auto.
  const cur = typeof getModel === "function" ? getModel() : "auto";
  if (cur !== "auto") {
    if (disabled.has(cur)) {
      setModel("auto");
      return;
    }
    const curItem = ms.querySelector(`.dd-item[data-value="${cur}"]`);
    if (
      !curItem ||
      curItem.style.display === "none" ||
      curItem.classList.contains("disabled")
    ) {
      setModel("auto");
      return;
    }
  }

  if (typeof applyModelUI === "function") applyModelUI();
}

function applyIdeSettings() {
  if (typeof applyTheme === "function") applyTheme();
  const stepsEl = document.getElementById("agentMaxSteps");
  if (stepsEl && window.ideSettings.agentMaxSteps) {
    stepsEl.value = String(window.ideSettings.agentMaxSteps);
  }
  applyEditorSettingsToCM();
  applyProviderVisibility();
  try {
    window.AICH?.plugins?.dispatch?.("onIdeSettingsChanged", window.ideSettings);
  } catch (e) {
    console.warn("onIdeSettingsChanged:", e);
  }
}

function applyEditorSettingsToCM() {
  if (!window.cm || !window.cm.instance) return;
  try {
    if (typeof window.cm.instance.setFontSize === "function") {
      window.cm.instance.setFontSize(window.ideSettings.editorFontSize);
    }
    if (typeof window.cm.instance.setTabSize === "function") {
      window.cm.instance.setTabSize(window.ideSettings.editorTabSize);
    }
    if (typeof window.cm.instance.setWordWrap === "function") {
      window.cm.instance.setWordWrap(window.ideSettings.editorWordWrap);
    }
    if (typeof window.cm.instance.setLineNumbers === "function") {
      window.cm.instance.setLineNumbers(window.ideSettings.editorLineNumbers);
    }
  } catch (e) {
    console.warn("applyEditorSettingsToCM:", e);
  }
}

window.loadIdeSettings = loadIdeSettings;
window.saveIdeSettings = saveIdeSettings;
window.applyIdeSettings = applyIdeSettings;
window.applyEditorSettingsToCM = applyEditorSettingsToCM;
window.getDisabledProviders = getDisabledProviders;
window.getDisabledProvidersArray = getDisabledProvidersArray;
window.applyProviderVisibility = applyProviderVisibility;
