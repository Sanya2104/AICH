// sources/js/ide-settings-ui.js
// UI настроек IDE: меню слева, формы, карточки тем, плагинные секции.
// Core (load/save/apply) — в ide-settings-core.js.

const IDE_SETTINGS_SECTIONS = [
  { id: "main", icon: '<i class="ti ti-settings"></i>', label: "Основное" },
  { id: "editor", icon: '<i class="ti ti-note"></i>', label: "Редактор" },
  { id: "ai", icon: '<i class="ti ti-robot"></i>', label: "ИИ" },
  { id: "plugins", icon: '<i class="ti ti-puzzle"></i>', label: "Плагины" },
];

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

let _ideSettingsRendered = false;
let _ideSettingsActiveSection = "main";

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
    btn.innerHTML = `<span class="ide-settings-menu-icon">${sec.icon || '<i class="ti ti-settings"></i>'}</span><span class="ide-settings-menu-label">${Utils.escapeHtmlFull(sec.label || sec.id)}</span>`;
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
          Utils.escapeHtmlFull(e.message || e) +
          "</div>";
      }
    } else {
      contentEl.innerHTML =
        '<div class="ide-settings-empty">Раздел не найден</div>';
    }
  }
}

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
      `<span class="theme-card-label">${Utils.escapeHtmlFull(o.label)}</span>`;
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

  // История сессий и сниппеты файлов хранятся в localStorage без шифрования
  // (возможны секреты). Строка «Приватность» в стиле остальных настроек:
  // текст слева, кнопка очистки справа.
  const privacyGroup = document.createElement("div");
  privacyGroup.className = "ide-settings-group";
  const privH = document.createElement("h3");
  privH.textContent = "Приватность";
  privacyGroup.appendChild(privH);

  const row = document.createElement("div");
  row.className = "ide-settings-row";

  const left = document.createElement("div");
  left.className = "ide-settings-row-label";
  left.innerHTML =
    '<span class="ide-settings-row-title">Очистить сохранённые данные</span>' +
    '<span class="ide-settings-row-hint">Удалит историю всех сессий чата и сохранённое состояние приложения. ' +
    "Настройки ИИ, темы и пути останутся. Данные хранятся в localStorage профиля WebView2 без шифрования — " +
    "профиль можно удалить вручную (.data/WebView2Data).</span>";

  const right = document.createElement("div");
  right.className = "ide-settings-row-control";

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "ide-settings-clear-btn";
  clearBtn.innerHTML = '<i class="ti ti-trash"></i> Очистить';
  clearBtn.onclick = () => clearAppData();

  right.appendChild(clearBtn);
  row.appendChild(left);
  row.appendChild(right);
  privacyGroup.appendChild(row);
  wrap.appendChild(privacyGroup);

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

  wrap.appendChild(
    makeGroup("Открытие файлов", [
      makeToggleRow(
        "editorRememberScroll",
        "Запоминать позицию при закрытии",
        "При открытии файла прокручивать к строке, где работа была остановлена",
      ),
    ]),
  );

  root.appendChild(wrap);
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

  const providersList = window.AICH?.aiProviders || [];
  const disabled = getDisabledProviders();
  const enabledCount = providersList.filter((p) => !disabled.has(p.id)).length;

  const modelsH = document.createElement("h3");
  modelsH.textContent = `Модели ИИ — включено ${enabledCount} из ${providersList.length}`;
  modelsGroup.appendChild(modelsH);

  if (!providersList.length) {
    const empty = document.createElement("div");
    empty.className = "ide-settings-empty";
    empty.textContent = "Список моделей не загружен. Перезапустите приложение.";
    modelsGroup.appendChild(empty);
    wrap.appendChild(modelsGroup);
    root.appendChild(wrap);
    return;
  }

  for (const m of providersList) {
    const row = document.createElement("div");
    row.className = "ide-settings-row ide-icon-row";

    const icon = document.createElement("div");
    icon.className = "ide-icon-box";
    icon.innerHTML = m.icon || '<i class="ti ti-brain"></i>';
    row.appendChild(icon);

    const left = document.createElement("div");
    left.className = "ide-settings-row-label";
    left.innerHTML =
      `<span class="ide-settings-row-title">${Utils.escapeHtmlFull(m.name)}</span>` +
      `<span class="ide-settings-row-hint">${Utils.escapeHtmlFull(m.id)}</span>`;

    const right = document.createElement("div");
    right.className = "ide-settings-row-control";

    // Бейдж «не настроено» для configurable-модели с пустыми required.
    if (m.configurable && !isConfigurableReady(m.configurable.key)) {
      const warn = document.createElement("span");
      warn.innerHTML =
        '<i class="ti ti-settings" aria-hidden="true"></i> не настроено';
      warn.title = "Заполните обязательные поля в настройках модели";
      warn.style.cssText =
        "font-size: 11px; color: #e8b543; margin-right: 8px; white-space: nowrap;";
      right.appendChild(warn);
    }

    if (m.configurable) {
      const cfgBtn = document.createElement("button");
      cfgBtn.type = "button";
      cfgBtn.innerHTML = '<i class="ti ti-settings" aria-hidden="true"></i>';
      cfgBtn.title = "Настроить модель";
      cfgBtn.style.background = "transparent";
      cfgBtn.style.border = "1px solid rgba(128,128,128,0.4)";
      cfgBtn.style.borderRadius = "4px";
      cfgBtn.style.padding = "4px 8px";
      cfgBtn.style.cursor = "pointer";
      cfgBtn.style.color = "inherit";
      cfgBtn.style.fontSize = "16px";
      cfgBtn.style.marginRight = "8px";
      cfgBtn.style.lineHeight = "1";
      cfgBtn.onclick = () => {
        const next = row.nextElementSibling;
        if (next && next.dataset && next.dataset.configPanelFor === m.id) {
          next.remove();
          return;
        }
        const panel = _makeModelConfigPanel(m);
        panel.dataset.configPanelFor = m.id;
        row.parentNode.insertBefore(panel, row.nextSibling);
      };
      right.appendChild(cfgBtn);
    }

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
      const newCount = providersList.filter((p) => !cur.has(p.id)).length;
      modelsH.textContent = `Модели ИИ — включено ${newCount} из ${providersList.length}`;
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

function _makeModelConfigPanel(model) {
  const panel = document.createElement("div");
  panel.style.margin = "0 0 8px 0";
  panel.style.padding = "8px 12px";
  panel.style.borderLeft = "2px solid rgba(128,128,128,0.4)";
  panel.style.borderRadius = "4px";
  panel.style.background = "rgba(128,128,128,0.06)";

  const cfgKey = model.configurable.key;
  const fields = model.configurable.fields || [];
  const cfgs = getProviderConfigs();
  const current = cfgs[cfgKey] || {};

  for (const f of fields) {
    const fieldRow = document.createElement("div");
    fieldRow.className = "ide-settings-row";

    const left = document.createElement("div");
    left.className = "ide-settings-row-label";
    left.innerHTML =
      `<span class="ide-settings-row-title">${Utils.escapeHtmlFull(f.label || f.name)}</span>` +
      (f.hint
        ? `<span class="ide-settings-row-hint">${Utils.escapeHtmlFull(f.hint)}</span>`
        : "");

    const right = document.createElement("div");
    right.className = "ide-settings-row-control";

    const input = document.createElement("input");
    input.type = f.type === "password" ? "password" : "text";
    input.className = "ide-settings-text-input";
    if (f.placeholder) input.placeholder = f.placeholder;
    input.value = String(current[f.name] || "");
    input.onchange = () => {
      const cur = { ...(window.ideSettings.providerConfigs || {}) };
      const curCfg = { ...(cur[cfgKey] || {}) };
      curCfg[f.name] = input.value.trim();
      cur[cfgKey] = curCfg;
      window.ideSettings.providerConfigs = cur;
      saveIdeSettings();
      applyProviderVisibility();
      if (typeof refreshProvidersStatus === "function") {
        try {
          refreshProvidersStatus();
        } catch {}
      }
    };

    right.appendChild(input);
    fieldRow.appendChild(left);
    fieldRow.appendChild(right);
    panel.appendChild(fieldRow);
  }

  return panel;
}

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
    row.className = "ide-settings-row ide-icon-row";

    const icon = document.createElement("div");
    icon.className = "ide-icon-box";
    icon.innerHTML = m.icon || '<i class="ti ti-plug"></i>';
    row.appendChild(icon);

    const left = document.createElement("div");
    left.className = "ide-settings-row-label";

    const title = document.createElement("span");
    title.className = "ide-settings-row-title";
    title.textContent = m.name || m.id;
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
      // Сначала обновляем disabledPlugins, потом setPluginEnabled (он
      // вызывает renderFileList) — иначе badgeFor/file-icon хук видят
      // старое состояние и бейджи не меняются до перезагрузки.
      const cur = new Set(window.ideSettings.disabledPlugins || []);
      if (cb.checked) cur.delete(m.id);
      else cur.add(m.id);
      // Присваиваем НОВОЕ состояние ДО setPluginEnabled — иначе
      // getDisabledSet()/badgeFor видят старое состояние при renderFileList.
      window.ideSettings.disabledPlugins = [...cur];
      const ok = window.AICH?.plugins?.setPluginEnabled?.(m.id, cb.checked);
      if (ok === false) {
        cb.checked = !cb.checked;
        return;
      }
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

window.ensureIdeSettingsRendered = ensureIdeSettingsRendered;
window.switchIdeSettingsTab = switchIdeSettingsTab;
