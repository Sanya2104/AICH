// sources/js/ide-settings.js
// Раздел «Настройки IDE»: меню слева, контент справа.
// Знает о плагинных секциях через window.AICH.plugins.getSettingsSections().

const IDE_SETTINGS_KEY = "aich.ideSettings.v1";

const DEFAULT_IDE_SETTINGS = {
  // Основное
  theme: "dark",
  soundEnabled: true,
  soundVolume: 0.08,
  autosaveOnBlur: false,
  confirmOnClose: true,
  // Редактор
  editorFontSize: 13,
  editorTabSize: 2,
  editorWordWrap: false,
  editorLineNumbers: true,
  // ИИ
  agentMaxSteps: 40,
  showReasoning: true,
  disabledProviders: [],
  freeLlmApiEnabled: false,
  freeLlmApiBaseUrl: "",
  freeLlmApiKey: "",
  // Плагины
  disabledPlugins: [],
  // Android
  adbPath: "",
};

window.ideSettings = { ...DEFAULT_IDE_SETTINGS };

const IDE_MODEL_LIST = [
  { id: "kilo-auto", name: "Kilo Auto" },
  { id: "pollinations-openai", name: "Pollinations" },
  { id: "pollinations-mistral", name: "Pollinations Mistral" },
  { id: "pollinations-deepseek", name: "Pollinations DeepSeek" },
  { id: "airforce-gpt4o-mini", name: "Airforce GPT-4o-mini" },
  { id: "ovh-gpt-oss", name: "OVHcloud gpt-oss" },
  { id: "llm7-default", name: "LLM7 default" },
  { id: "llm7-deepseek", name: "LLM7 DeepSeek R1" },
  { id: "llm7-gemini", name: "LLM7 Gemini Flash" },
  { id: "hackclub", name: "Hack Club AI" },
  { id: "blockrun", name: "BlockRun" },
  { id: "vireonix", name: "Vireonix" },
  { id: "ch-at", name: "ch.at" },
];

let _ideSettingsRendered = false;
let _ideSettingsActiveSection = "main";

function loadIdeSettings() {
  try {
    const raw = localStorage.getItem(IDE_SETTINGS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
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
  window.ideSettings.showReasoning = true;
  const validThemes = ["dark", "light", "system"];
  if (!validThemes.includes(window.ideSettings.theme)) {
    window.ideSettings.theme = "dark";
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
  const arr = window.ideSettings?.disabledProviders;
  return Array.isArray(arr) ? arr.slice() : [];
}

function applyProviderVisibility() {
  const ms = getModelSelect();
  if (!ms) return;
  const disabled = getDisabledProviders();
  const freeCfg =
    typeof getFreeLlmApiConfig === "function" ? getFreeLlmApiConfig() : null;
  for (const item of ms.querySelectorAll(".dd-item")) {
    const v = item.dataset.value;
    if (v === "auto") continue;
    if (v === "freellmapi") {
      item.style.display = freeCfg ? "" : "none";
      continue;
    }
    item.style.display = disabled.has(v) ? "none" : "";
  }
  const cur = typeof getModel === "function" ? getModel() : "auto";
  if (cur !== "auto" && cur !== "freellmapi" && disabled.has(cur)) {
    setModel("auto");
    return;
  }
  if (cur === "freellmapi" && !freeCfg) setModel("auto");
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
window.applyEditorSettingsToCM = applyEditorSettingsToCM;

// ─── UI ───

const IDE_SETTINGS_SECTIONS = [
  { id: "main", icon: "⚙️", label: "Основное" },
  { id: "editor", icon: "📝", label: "Редактор" },
  { id: "ai", icon: "🤖", label: "ИИ" },
  { id: "proxy", icon: "🌐", label: "Прокси" },
  { id: "plugins", icon: "🧩", label: "Плагины" },
];

function _allSettingsSections() {
  const pluginSections = window.AICH?.plugins?.getSettingsSections?.() || [];
  return [...IDE_SETTINGS_SECTIONS, ...pluginSections];
}

function ensureIdeSettingsRendered() {
  if (_ideSettingsRendered) {
    renderIdeSettingsContent(_ideSettingsActiveSection);
    return;
  }
  _ideSettingsRendered = true;
  renderIdeSettingsMenu();
  renderIdeSettingsContent(_ideSettingsActiveSection);
}

function renderIdeSettingsMenu() {
  const menuEl = document.getElementById("ideSettingsMenu");
  if (!menuEl) return;
  menuEl.innerHTML = "";
  for (const sec of _allSettingsSections()) {
    const btn = document.createElement("button");
    btn.className =
      "ide-settings-menu-item" +
      (sec.id === _ideSettingsActiveSection ? " active" : "");
    btn.dataset.sectionId = sec.id;
    btn.innerHTML = `<span class="ide-settings-menu-icon">${sec.icon || "⚙️"}</span><span class="ide-settings-menu-label">${_escapeText(sec.label || sec.id)}</span>`;
    btn.onclick = () => switchIdeSettingsTab(sec.id);
    menuEl.appendChild(btn);
  }
}

function switchIdeSettingsTab(id) {
  if (_ideSettingsActiveSection === id) return;
  _ideSettingsActiveSection = id;
  const menuEl = document.getElementById("ideSettingsMenu");
  if (menuEl) {
    menuEl.querySelectorAll(".ide-settings-menu-item").forEach((el) => {
      el.classList.toggle("active", el.dataset.sectionId === id);
    });
  }
  renderIdeSettingsContent(id);
}

function renderIdeSettingsContent(id) {
  const contentEl = document.getElementById("ideSettingsContent");
  if (!contentEl) return;
  contentEl.innerHTML = "";
  if (id === "main") renderMainSettings(contentEl);
  else if (id === "editor") renderEditorSettings(contentEl);
  else if (id === "ai") renderAISettings(contentEl);
  else if (id === "proxy") renderProxySettings(contentEl);
  else if (id === "plugins") renderPluginsSettings(contentEl);
  else {
    const pluginSec = (
      window.AICH?.plugins?.getSettingsSections?.() || []
    ).find((s) => s.id === id);
    if (pluginSec && typeof pluginSec.render === "function") {
      try {
        pluginSec.render(contentEl);
      } catch (e) {
        contentEl.innerHTML =
          '<div class="ide-settings-empty">Ошибка: ' +
          _escapeText(e.message || e) +
          "</div>";
      }
    } else {
      contentEl.innerHTML =
        '<div class="ide-settings-empty">Раздел не найден</div>';
    }
  }
}

// ─── Карточки выбора темы ───

const THEME_CARD_ICONS = {
  light:
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>' +
    "</svg>",
  dark:
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>' +
    "</svg>",
  system:
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>' +
    '<line x1="8" y1="21" x2="16" y2="21"/>' +
    '<line x1="12" y1="17" x2="12" y2="21"/>' +
    "</svg>",
};

function makeThemeCardsRow() {
  const row = document.createElement("div");
  row.className = "ide-settings-row";

  const cards = document.createElement("div");
  cards.className = "theme-cards";

  const options = [
    { value: "light", label: "Светлая" },
    { value: "dark", label: "Тёмная" },
    { value: "system", label: "Система" },
  ];

  const buttons = [];

  for (const o of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-card";
    btn.dataset.value = o.value;
    btn.innerHTML =
      THEME_CARD_ICONS[o.value] +
      `<span class="theme-card-label">${_escapeText(o.label)}</span>`;
    if (window.ideSettings.theme === o.value) btn.classList.add("active");

    btn.onclick = () => {
      window.ideSettings.theme = o.value;
      saveIdeSettings();
      buttons.forEach((b) =>
        b.classList.toggle("active", b.dataset.value === o.value),
      );
      applyIdeSettings();
    };

    buttons.push(btn);
    cards.appendChild(btn);
  }

  row.appendChild(cards);
  return row;
}

function renderMainSettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("Основное", "Общие настройки приложения"));

  wrap.appendChild(makeGroup("Оформление", [makeThemeCardsRow()]));

  wrap.appendChild(
    makeGroup("Поведение", [
      makeToggleRow(
        "soundEnabled",
        "Звук уведомлений",
        "Проигрывать короткий звук при завершении ответа ИИ",
      ),
      makeRangeRow(
        "soundVolume",
        "Громкость звука",
        "От 0 до 100%",
        0,
        1,
        0.01,
        (v) => Math.round(v * 100) + "%",
      ),
      makeToggleRow(
        "autosaveOnBlur",
        "Автосохранение при потере фокуса",
        "Сохранять все изменённые вкладки при переключении на другое окно",
      ),
      makeToggleRow(
        "confirmOnClose",
        "Подтверждать закрытие проекта",
        "Спрашивать, если есть несохранённые изменения",
      ),
    ]),
  );

  root.appendChild(wrap);
}

function renderEditorSettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("Редактор", "Настройки CodeMirror"));

  wrap.appendChild(
    makeGroup("Внешний вид", [
      makeNumberRow("editorFontSize", "Размер шрифта", "10–24 px", 10, 24, 1),
      makeNumberRow("editorTabSize", "Ширина таба", "1–8 пробелов", 1, 8, 1),
      makeToggleRow(
        "editorWordWrap",
        "Переносить длинные строки",
        "Включить word wrap",
      ),
      makeToggleRow(
        "editorLineNumbers",
        "Показывать номера строк",
        "Гуттер слева от кода",
      ),
    ]),
  );

  root.appendChild(wrap);
}

function _escapeText(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderAISettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("ИИ", "Настройки агента и моделей"));

  const providerGroup = document.createElement("div");
  providerGroup.className = "ide-settings-group";

  const stepsRow = makeRangeRow(
    "agentMaxSteps",
    "Лимит шагов агента",
    "5–300 шагов за один запуск агента (ползунок)",
    5,
    300,
    5,
    (v) => `${v} шагов`,
  );
  providerGroup.appendChild(stepsRow);

  wrap.appendChild(providerGroup);

  const modelsGroup = document.createElement("div");
  modelsGroup.className = "ide-settings-group";

  const disabled = getDisabledProviders();
  const enabledCount = IDE_MODEL_LIST.length - disabled.size;

  const modelsH = document.createElement("h3");
  modelsH.textContent = `Модели ИИ — включено ${enabledCount} из ${IDE_MODEL_LIST.length}`;
  modelsGroup.appendChild(modelsH);

  for (const m of IDE_MODEL_LIST) {
    const row = document.createElement("div");
    row.className = "ide-settings-row";

    const left = document.createElement("div");
    left.className = "ide-settings-row-label";
    left.innerHTML =
      `<span class="ide-settings-row-title">${_escapeText(m.name)}</span>` +
      `<span class="ide-settings-row-hint">${_escapeText(m.id)}</span>`;

    const right = document.createElement("div");
    right.className = "ide-settings-row-control";

    const switchLabel = document.createElement("label");
    switchLabel.className = "switch";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !disabled.has(m.id);
    cb.title = "Включить / отключить модель";
    cb.onchange = () => {
      const cur = new Set(window.ideSettings.disabledProviders || []);
      if (cb.checked) cur.delete(m.id);
      else cur.add(m.id);
      window.ideSettings.disabledProviders = [...cur];
      saveIdeSettings();
      applyProviderVisibility();
      const newCount = IDE_MODEL_LIST.length - cur.size;
      modelsH.textContent = `Модели ИИ — включено ${newCount} из ${IDE_MODEL_LIST.length}`;
      if (typeof refreshProvidersStatus === "function") {
        try {
          refreshProvidersStatus();
        } catch {}
      }
    };

    const slider = document.createElement("span");
    slider.className = "slider";
    switchLabel.appendChild(cb);
    switchLabel.appendChild(slider);

    right.appendChild(switchLabel);
    row.appendChild(left);
    row.appendChild(right);
    modelsGroup.appendChild(row);
  }

  wrap.appendChild(modelsGroup);
  root.appendChild(wrap);
}

function renderProxySettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("Прокси", "Настройки FreeLLMAPI"));

  const freeGroup = document.createElement("div");
  freeGroup.className = "ide-settings-group";

  const refreshAfterProxyChange = () => {
    applyProviderVisibility();
    if (typeof refreshProvidersStatus === "function") {
      try {
        refreshProvidersStatus();
      } catch {}
    }
  };

  const enableRow = document.createElement("div");
  enableRow.className = "ide-settings-row";
  const enableLeft = document.createElement("div");
  enableLeft.className = "ide-settings-row-label";
  enableLeft.innerHTML =
    `<span class="ide-settings-row-title">Использовать FreeLLMAPI</span>` +
    `<span class="ide-settings-row-hint">Единый OpenAI-совместимый прокси (Groq, Cerebras, Mistral, OpenRouter и др.). Если выключено — используется встроенный fallback.</span>`;
  const enableRight = document.createElement("div");
  enableRight.className = "ide-settings-row-control";

  const enableSwitch = document.createElement("label");
  enableSwitch.className = "switch";
  const enableCb = document.createElement("input");
  enableCb.type = "checkbox";
  enableCb.checked = !!window.ideSettings.freeLlmApiEnabled;
  enableCb.onchange = () => {
    window.ideSettings.freeLlmApiEnabled = enableCb.checked;
    saveIdeSettings();
    refreshAfterProxyChange();
  };
  const enableSlider = document.createElement("span");
  enableSlider.className = "slider";
  enableSwitch.appendChild(enableCb);
  enableSwitch.appendChild(enableSlider);

  enableRight.appendChild(enableSwitch);
  enableRow.appendChild(enableLeft);
  enableRow.appendChild(enableRight);
  freeGroup.appendChild(enableRow);

  const urlRow = document.createElement("div");
  urlRow.className = "ide-settings-row";
  const urlLeft = document.createElement("div");
  urlLeft.className = "ide-settings-row-label";
  urlLeft.innerHTML =
    `<span class="ide-settings-row-title">Base URL</span>` +
    `<span class="ide-settings-row-hint">Например: http://localhost:3001/v1</span>`;
  const urlRight = document.createElement("div");
  urlRight.className = "ide-settings-row-control";
  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.className = "ide-settings-text-input";
  urlInput.placeholder = "http://localhost:3001/v1";
  urlInput.value = window.ideSettings.freeLlmApiBaseUrl || "";
  urlInput.onchange = () => {
    window.ideSettings.freeLlmApiBaseUrl = urlInput.value.trim();
    saveIdeSettings();
    refreshAfterProxyChange();
  };
  urlRight.appendChild(urlInput);
  urlRow.appendChild(urlLeft);
  urlRow.appendChild(urlRight);
  freeGroup.appendChild(urlRow);

  const keyRow = document.createElement("div");
  keyRow.className = "ide-settings-row";
  const keyLeft = document.createElement("div");
  keyLeft.className = "ide-settings-row-label";
  keyLeft.innerHTML =
    `<span class="ide-settings-row-title">API Key</span>` +
    `<span class="ide-settings-row-hint">Единый ключ из панели FreeLLMAPI</span>`;
  const keyRight = document.createElement("div");
  keyRight.className = "ide-settings-row-control";
  const keyInput = document.createElement("input");
  keyInput.type = "password";
  keyInput.className = "ide-settings-text-input";
  keyInput.placeholder = "freellmapi-...";
  keyInput.value = window.ideSettings.freeLlmApiKey || "";
  keyInput.onchange = () => {
    window.ideSettings.freeLlmApiKey = keyInput.value.trim();
    saveIdeSettings();
    refreshAfterProxyChange();
  };
  keyRight.appendChild(keyInput);
  keyRow.appendChild(keyLeft);
  keyRow.appendChild(keyRight);
  freeGroup.appendChild(keyRow);

  wrap.appendChild(freeGroup);
  root.appendChild(wrap);
}

// ─── Плагины ───

function renderPluginsSettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("Плагины", "Управление подключёнными плагинами"));

  const manifests = window.AICH?.plugins?.getManifests?.() || [];
  const disabled = new Set(window.ideSettings.disabledPlugins || []);
  const enabledCount =
    manifests.length - manifests.filter((m) => disabled.has(m.id)).length;

  const group = document.createElement("div");
  group.className = "ide-settings-group";

  const h = document.createElement("h3");
  h.textContent = `Подключено ${enabledCount} из ${manifests.length}`;
  group.appendChild(h);

  if (!manifests.length) {
    const empty = document.createElement("div");
    empty.className = "ide-settings-empty";
    empty.textContent = "Плагины не найдены.";
    group.appendChild(empty);
    wrap.appendChild(group);
    root.appendChild(wrap);
    return;
  }

  for (const m of manifests) {
    const row = document.createElement("div");
    row.className = "ide-settings-row";

    const left = document.createElement("div");
    left.className = "ide-settings-row-label";

    const title = document.createElement("span");
    title.className = "ide-settings-row-title";
    const iconSpan = document.createElement("span");
    iconSpan.textContent = m.icon || "🔌";
    iconSpan.style.marginRight = "6px";
    title.appendChild(iconSpan);
    title.appendChild(document.createTextNode(m.name || m.id));
    left.appendChild(title);

    const hint = document.createElement("span");
    hint.className = "ide-settings-row-hint";
    hint.textContent = m.description || m.id;
    left.appendChild(hint);

    const right = document.createElement("div");
    right.className = "ide-settings-row-control";

    const switchLabel = document.createElement("label");
    switchLabel.className = "switch";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !disabled.has(m.id);
    cb.title = "Включить / отключить плагин";
    cb.onchange = () => {
      const ok = window.AICH?.plugins?.setPluginEnabled?.(m.id, cb.checked);
      if (ok === false) {
        cb.checked = !cb.checked;
        return;
      }
      const cur = new Set(window.ideSettings.disabledPlugins || []);
      if (cb.checked) cur.delete(m.id);
      else cur.add(m.id);
      window.ideSettings.disabledPlugins = [...cur];
      saveIdeSettings();
      const newEnabled = manifests.length - cur.size;
      h.textContent = `Подключено ${newEnabled} из ${manifests.length}`;
    };

    const slider = document.createElement("span");
    slider.className = "slider";
    switchLabel.appendChild(cb);
    switchLabel.appendChild(slider);

    right.appendChild(switchLabel);
    row.appendChild(left);
    row.appendChild(right);
    group.appendChild(row);
  }

  wrap.appendChild(group);
  root.appendChild(wrap);
}

// ─── Хелперы ───

function makeHeader(title, subtitle) {
  const el = document.createElement("div");
  el.className = "ide-settings-header";
  el.innerHTML = `<h2>${title}</h2>` + (subtitle ? `<p>${subtitle}</p>` : "");
  return el;
}

function makeGroup(title, rows) {
  const el = document.createElement("div");
  el.className = "ide-settings-group";
  const h = document.createElement("h3");
  h.textContent = title;
  el.appendChild(h);
  for (const r of rows) el.appendChild(r);
  return el;
}

function makeToggleRow(key, label, hint) {
  const row = document.createElement("div");
  row.className = "ide-settings-row";
  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">${label}</span>` +
    (hint ? `<span class="ide-settings-row-hint">${hint}</span>` : "");
  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const switchLabel = document.createElement("label");
  switchLabel.className = "switch";

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = !!window.ideSettings[key];
  cb.onchange = () => {
    window.ideSettings[key] = cb.checked;
    saveIdeSettings();
    applyIdeSettings();
  };

  const slider = document.createElement("span");
  slider.className = "slider";
  switchLabel.appendChild(cb);
  switchLabel.appendChild(slider);

  right.appendChild(switchLabel);
  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function makeNumberRow(key, label, hint, min, max, step) {
  const row = document.createElement("div");
  row.className = "ide-settings-row";
  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">${label}</span>` +
    (hint ? `<span class="ide-settings-row-hint">${hint}</span>` : "");
  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const inp = document.createElement("input");
  inp.type = "number";
  inp.id = key;
  inp.min = String(min);
  inp.max = String(max);
  inp.step = String(step);
  inp.value = String(
    window.ideSettings[key] ?? (key === "agentMaxSteps" ? 40 : min),
  );
  inp.onchange = () => {
    let v = parseInt(inp.value, 10);
    if (!Number.isFinite(v)) v = min;
    v = Math.max(min, Math.min(max, v));
    inp.value = String(v);
    window.ideSettings[key] = v;
    saveIdeSettings();
    applyIdeSettings();
  };

  right.appendChild(inp);
  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function makeRangeRow(key, label, hint, min, max, step, formatter) {
  const row = document.createElement("div");
  row.className = "ide-settings-row";
  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">${label}</span>` +
    (hint ? `<span class="ide-settings-row-hint">${hint}</span>` : "");
  const right = document.createElement("div");
  right.className = "ide-settings-row-control ide-settings-row-range";

  const inp = document.createElement("input");
  inp.type = "range";
  inp.id = key;
  inp.min = String(min);
  inp.max = String(max);
  inp.step = String(step);
  inp.value = String(window.ideSettings[key] ?? min);

  const val = document.createElement("span");
  val.className = "ide-settings-range-value";
  val.textContent = formatter ? formatter(Number(inp.value)) : inp.value;

  inp.oninput = () => {
    val.textContent = formatter ? formatter(Number(inp.value)) : inp.value;
  };
  inp.onchange = () => {
    const v = Number(inp.value);
    window.ideSettings[key] = v;
    saveIdeSettings();
    applyIdeSettings();
  };

  right.appendChild(inp);
  right.appendChild(val);
  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function makeSelectRow(key, label, hint, options) {
  const row = document.createElement("div");
  row.className = "ide-settings-row";
  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">${label}</span>` +
    (hint ? `<span class="ide-settings-row-hint">${hint}</span>` : "");
  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const sel = document.createElement("select");
  sel.className = "ide-provider-select";
  sel.id = key;
  for (const o of options) {
    const opt = document.createElement("option");
    opt.value = o.value;
    opt.textContent = o.label;
    if (window.ideSettings[key] === o.value) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.onchange = () => {
    window.ideSettings[key] = sel.value;
    saveIdeSettings();
    applyIdeSettings();
  };

  right.appendChild(sel);
  row.appendChild(left);
  row.appendChild(right);
  return row;
}

// ─── Хук на switchSection ───

(function hookSwitchSection() {
  const orig = window.switchSection;
  if (typeof orig !== "function") return;
  window.switchSection = function (name, force) {
    orig(name, force);
    if (name === "settings") ensureIdeSettingsRendered();
  };
})();

window.loadIdeSettings = loadIdeSettings;
window.saveIdeSettings = saveIdeSettings;
window.applyIdeSettings = applyIdeSettings;
window.ensureIdeSettingsRendered = ensureIdeSettingsRendered;
window.switchIdeSettingsTab = switchIdeSettingsTab;
window.getDisabledProviders = getDisabledProviders;
window.getDisabledProvidersArray = getDisabledProvidersArray;
window.applyProviderVisibility = applyProviderVisibility;
