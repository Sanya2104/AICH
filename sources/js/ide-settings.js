// sources/js/ide-settings.js
// Раздел «Настройки IDE»: меню слева, контент справа.
// Хранит настройки в localStorage, применяет к редактору, звуку, теме.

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
  { id: "main", icon: "⚙", label: "Основное" },
  { id: "editor", icon: "📝", label: "Редактор" },
  { id: "ai", icon: "🤖", label: "ИИ" },
  { id: "android", icon: "📱", label: "Android" },
  { id: "proxy", icon: "🌐", label: "Прокси" },
];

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
  for (const sec of IDE_SETTINGS_SECTIONS) {
    const btn = document.createElement("button");
    btn.className =
      "ide-settings-menu-item" +
      (sec.id === _ideSettingsActiveSection ? " active" : "");
    btn.dataset.sectionId = sec.id;
    btn.innerHTML = `<span class="ide-settings-menu-icon">${sec.icon}</span><span class="ide-settings-menu-label">${sec.label}</span>`;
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
  else if (id === "android") renderAndroidSettings(contentEl);
  else if (id === "proxy") renderProxySettings(contentEl);
  else
    contentEl.innerHTML =
      '<div class="ide-settings-empty">Раздел не найден</div>';
}

function renderMainSettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(makeHeader("Основное", "Общие настройки приложения"));

  wrap.appendChild(
    makeGroup("Оформление", [
      makeSelectRow(
        "theme",
        "Тема оформления",
        "Светлая / Тёмная / Системная",
        [
          { value: "dark", label: "Тёмная" },
          { value: "light", label: "Светлая" },
          { value: "system", label: "Системная" },
        ],
      ),
    ]),
  );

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

function renderAndroidSettings(root) {
  const wrap = document.createElement("div");
  wrap.className = "ide-settings-form";

  wrap.appendChild(
    makeHeader(
      "Android",
      "Настройки Android SDK и adb (используется в разделе Logcat)",
    ),
  );

  const group = document.createElement("div");
  group.className = "ide-settings-group";

  const h = document.createElement("h3");
  h.textContent = "adb (Android Debug Bridge)";
  group.appendChild(h);

  const row = document.createElement("div");
  row.className = "ide-settings-row";

  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    `<span class="ide-settings-row-title">Путь к adb</span>` +
    `<span class="ide-settings-row-hint">Полный путь к adb.exe / adb. Оставьте пустым для автопоиска: PATH, ANDROID_HOME, ANDROID_SDK_ROOT и стандартные пути Android SDK.</span>`;

  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "ide-settings-text-input";
  input.id = "ideAdbPath";
  input.style.width = "320px";
  input.placeholder =
    "C:\\Users\\<user>\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe";
  input.value = window.ideSettings.adbPath || "";
  input.onchange = () => {
    window.ideSettings.adbPath = input.value.trim();
    saveIdeSettings();
  };

  const browseBtn = document.createElement("button");
  browseBtn.type = "button";
  browseBtn.className = "ide-settings-inline-btn";
  browseBtn.textContent = "📁 Обзор…";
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
      saveIdeSettings();
    } catch (e) {
      showAlert("Ошибка: " + (e.message || e));
    }
  };

  const checkBtn = document.createElement("button");
  checkBtn.type = "button";
  checkBtn.className = "ide-settings-inline-btn";
  checkBtn.textContent = "✓ Проверить";
  checkBtn.title =
    "Проверить, что adb запускается, и показать список устройств";
  checkBtn.onclick = async () => {
    try {
      window.ideSettings.adbPath = input.value.trim();
      saveIdeSettings();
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

  right.appendChild(input);
  right.appendChild(browseBtn);
  right.appendChild(checkBtn);
  row.appendChild(left);
  row.appendChild(right);
  group.appendChild(row);

  wrap.appendChild(group);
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
