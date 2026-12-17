// sources/js/plugin-registry.js
// Frontend реестр плагинов AICH.
// Загружает плагины динамически по манифестам с бэкенда:
//   • <link> для стилей
//   • <section> из plugin-html → в .workspace
//   • кнопка на рельсе (перед «Настройки»)
//   • <script> для entry
// Предоставляет API: register, getSectionIds, getPaletteCommands,
// getSettingsSections, onSectionActivate / onSectionDeactivate, handleProgress.
// Плюс управление включением/отключением плагинов (disabledPlugins в ideSettings)
// и механизм dispatch для вызова хуков (onProjectLoaded, onFilesSaved, и т.п.).

window.AICH = window.AICH || {};

window.AICH.plugins = {
  _registry: new Map(),
  _manifests: [],
  _loaded: false,

  async loadAll() {
    if (this._loaded) return;
    this._loaded = true;

    let manifests = [];
    try {
      const res = await window.ipcCall("plugins-list");
      if (res.ok && Array.isArray(res.data)) manifests = res.data;
      else console.warn("[plugins] plugins-list failed:", res.data);
    } catch (e) {
      console.warn("[plugins] plugins-list error:", e);
    }

    manifests.sort((a, b) => (a.order || 100) - (b.order || 100));
    this._manifests = manifests;

    const workspace = document.querySelector(".workspace");
    const rail = document.getElementById("rail");
    const settingsBtn = rail
      ? rail.querySelector('[data-section="settings"]')
      : null;

    for (const m of manifests) {
      try {
        await this._loadPlugin(m, workspace, rail, settingsBtn);
      } catch (e) {
        console.error(`[plugins] ${m.id} load failed:`, e);
      }
    }

    // Применяем сохранённое состояние «включён/отключён» ко всем плагинам.
    this.applyDisabledState();

    console.log(
      `[plugins] frontend loaded: ${this._registry.size}/${manifests.length}`,
    );
  },

  async _loadPlugin(m, workspace, rail, settingsBtn) {
    // 1. Styles
    if (Array.isArray(m.styles)) {
      for (const s of m.styles) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = `sources/plugins/${m.id}/${s}`;
        document.head.appendChild(link);
      }
    }

    // 2. HTML section
    if (m.html && workspace) {
      const res = await window.ipcCall("plugin-file", {
        path: `${m.id}/${m.html}`,
      });
      if (!res.ok) throw new Error("HTML read failed: " + res.data);
      const wrapper = document.createElement("div");
      wrapper.innerHTML = res.data.trim();
      const section = wrapper.firstElementChild;
      if (section) workspace.appendChild(section);
    }

    // 3. Rail button
    if (m.section && rail) {
      const btn = document.createElement("button");
      btn.className = "rail-btn";
      btn.dataset.section = m.section;
      btn.title = m.name || m.section;
      const icon = document.createElement("span");
      icon.className = "rail-icon";
      icon.textContent = m.icon || "🔌";
      const label = document.createElement("span");
      label.className = "rail-label";
      label.textContent = m.label || m.name || m.section;
      btn.appendChild(icon);
      btn.appendChild(label);
      if (settingsBtn) rail.insertBefore(btn, settingsBtn);
      else rail.appendChild(btn);
    }

    // 4. Entry scripts (может быть строка или массив)
    const entries = Array.isArray(m.entry) ? m.entry : m.entry ? [m.entry] : [];
    for (const entry of entries) {
      await this._loadScript(`sources/plugins/${m.id}/${entry}`);
    }
  },

  _loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("script load failed: " + src));
      document.head.appendChild(s);
    });
  },

  register(id, runtime) {
    this._registry.set(id, runtime || {});
  },

  getSectionIds() {
    return this._manifests.map((m) => m.section).filter(Boolean);
  },

  getManifests() {
    return this._manifests.slice();
  },

  getPaletteCommands() {
    const cmds = [];
    for (const [id, rt] of this._registry) {
      if (Array.isArray(rt.paletteCommands)) {
        for (const c of rt.paletteCommands) cmds.push({ ...c, _plugin: id });
      }
    }
    return cmds;
  },

  getSettingsSections() {
    const sections = [];
    for (const [id, rt] of this._registry) {
      if (Array.isArray(rt.settingsSections)) {
        for (const s of rt.settingsSections) {
          sections.push({ ...s, _plugin: id });
        }
      }
    }
    return sections;
  },

  getPluginBySection(section) {
    const m = this._manifests.find((x) => x.section === section);
    return m ? this._registry.get(m.id) : null;
  },

  async onSectionActivate(section) {
    const rt = this.getPluginBySection(section);
    if (!rt) return;
    if (typeof rt.onActivate === "function") {
      try {
        await rt.onActivate(window.AICH_pluginCtx || {});
      } catch (e) {
        console.error("[plugins] onActivate:", e);
      }
    }
  },

  async onSectionDeactivate(section) {
    const rt = this.getPluginBySection(section);
    if (!rt) return;
    if (typeof rt.onDeactivate === "function") {
      try {
        await rt.onDeactivate(window.AICH_pluginCtx || {});
      } catch (e) {
        console.error("[plugins] onDeactivate:", e);
      }
    }
  },

  handleProgress(phase, id, msg) {
    for (const [, rt] of this._registry) {
      if (!Array.isArray(rt.progressPhases)) continue;
      if (!rt.progressPhases.includes(phase)) continue;
      if (typeof rt.onProgress === "function") {
        try {
          rt.onProgress(phase, id, msg);
          return true;
        } catch (e) {
          console.error("[plugins] onProgress:", e);
        }
      }
    }
    return false;
  },

  // ─── Управление включением/отключением плагинов ───

  getDisabledSet() {
    const arr = window.ideSettings?.disabledPlugins;
    return new Set(Array.isArray(arr) ? arr : []);
  },

  isSectionDisabled(section) {
    if (!section) return false;
    const m = this._manifests.find((x) => x.section === section);
    if (!m) return false;
    return this.getDisabledSet().has(m.id);
  },

  applyDisabledState() {
    const disabled = this.getDisabledSet();
    for (const m of this._manifests) {
      this._applyPluginVisibility(m, !disabled.has(m.id));
    }
  },

  _applyPluginVisibility(m, enabled) {
    if (!m || !m.section) return;
    const railBtn = document.querySelector(
      `.rail-btn[data-section="${m.section}"]`,
    );
    if (railBtn) railBtn.style.display = enabled ? "" : "none";

    const section = document.getElementById("section-" + m.section);
    if (section && !enabled) {
      if (
        typeof currentSection !== "undefined" &&
        currentSection === m.section
      ) {
        if (typeof window.switchSection === "function") {
          window.switchSection("project", true);
        }
      }
    }
  },

  setPluginEnabled(id, enabled) {
    const m = this._manifests.find((x) => x.id === id);
    if (!m) return false;
    this._applyPluginVisibility(m, !!enabled);
    return true;
  },

  // ─── Универсальный dispatch хуков ───
  // Позволяет ядру дёргать события (onProjectLoaded / onFilesSaved / ...)
  // без знания о конкретных плагинах.

  dispatch(eventName, ...args) {
    if (!eventName) return;
    for (const [id, rt] of this._registry) {
      if (typeof rt[eventName] === "function") {
        try {
          rt[eventName](...args);
        } catch (e) {
          console.error(`[plugins] ${id}.${eventName}:`, e);
        }
      }
    }
  },
};

// Общий контекст плагинов — доступ к глобальным хелперам ядра.
window.AICH_pluginCtx = {
  get currentRoot() {
    return typeof currentRoot !== "undefined" ? currentRoot : "";
  },
  get ideSettings() {
    return window.ideSettings || {};
  },
  get busy() {
    return typeof busy !== "undefined" ? busy : false;
  },
  get currentSection() {
    return typeof currentSection !== "undefined" ? currentSection : "";
  },
  ipcCall: (...args) => window.ipcCall(...args),
  switchSection: (...args) =>
    typeof switchSection === "function" ? switchSection(...args) : null,
  showAlert: (...args) =>
    typeof showAlert === "function" ? showAlert(...args) : null,
  showConfirm: (...args) =>
    typeof showConfirm === "function" ? showConfirm(...args) : null,
  saveState: (...args) =>
    typeof saveState === "function" ? saveState(...args) : null,
};
