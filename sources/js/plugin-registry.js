// sources/js/plugin-registry.js
// Frontend реестр плагинов AICH.
// Предоставляет API:
//   register, getSectionIds, getPaletteCommands, getSettingsSections,
//   onSectionActivate, onSectionDeactivate, handleProgress,
//   getDisabledSet, isSectionDisabled, applyDisabledState, setPluginEnabled,
//   dispatch, reloadPlugin,
//   addSidebarPanel, addEditorToolbarButton, addEditorPreviewPanel,
//   addHotkey, addFileBadge, getFileBadge.
// Использует Utils (sources/js/utils.js — подключается перед этим файлом).

window.AICH = window.AICH || {};

window.AICH.plugins = {
  _registry: new Map(),
  _manifests: [],
  _loaded: false,
  _panelControllers: new Map(),
  _toolbarControllers: new Map(),
  _sidebarControllers: new Map(),
  _fileBadgeControllers: new Map(),
  _fileIconFallback: null,
  _fileIconByName: null,
  _folderIcon: null,
  _hotkeys: [],
  _hotkeysBound: false,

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

    this.applyDisabledState();

    console.log(
      `[plugins] frontend loaded: ${this._registry.size}/${manifests.length}`,
    );
  },

  async _loadPlugin(m, workspace, rail, settingsBtn) {
    if (Array.isArray(m.styles)) {
      for (const s of m.styles) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = `sources/plugins/${m.id}/${s}?v=${Date.now()}`;
        link.dataset.pluginId = m.id;
        document.head.appendChild(link);
      }
    }

    if (m.html && workspace) {
      const res = await window.ipcCall("plugin-file", {
        path: `${m.id}/${m.html}`,
      });
      if (!res.ok) throw new Error("HTML read failed: " + res.data);
      const wrapper = document.createElement("div");
      wrapper.innerHTML = res.data.trim();
      const section = wrapper.firstElementChild;
      if (section) {
        section.dataset.pluginId = m.id;
        workspace.appendChild(section);
      }
    }

    if (m.section && rail) {
      const btn = document.createElement("button");
      btn.className = "rail-btn";
      btn.dataset.section = m.section;
      btn.dataset.pluginId = m.id;
      btn.title = m.name || m.section;
      const icon = document.createElement("span");
      icon.className = "rail-icon";
      icon.innerHTML = m.icon || '<i class="ti ti-plug"></i>';
      const label = document.createElement("span");
      label.className = "rail-label";
      label.textContent = m.label || m.name || m.section;
      btn.appendChild(icon);
      btn.appendChild(label);
      if (settingsBtn) rail.insertBefore(btn, settingsBtn);
      else rail.appendChild(btn);
    }

    const entries = Array.isArray(m.entry) ? m.entry : m.entry ? [m.entry] : [];
    for (const entry of entries) {
      await this._loadScript(
        `sources/plugins/${m.id}/${entry}?v=${Date.now()}`,
      );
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
    const rt = runtime || {};
    this._registry.set(id, rt);

    if (Array.isArray(rt.sidebarPanels)) {
      for (const p of rt.sidebarPanels) {
        try {
          this.addSidebarPanel({ ...p, _plugin: id });
        } catch (e) {
          console.error(`[plugins] ${id}.sidebarPanels:`, e);
        }
      }
    }
    if (Array.isArray(rt.toolbarButtons)) {
      for (const b of rt.toolbarButtons) {
        try {
          this.addEditorToolbarButton({ ...b, _plugin: id });
        } catch (e) {
          console.error(`[plugins] ${id}.toolbarButtons:`, e);
        }
      }
    }
    if (Array.isArray(rt.previewPanels)) {
      for (const p of rt.previewPanels) {
        try {
          this.addEditorPreviewPanel({ ...p, _plugin: id });
        } catch (e) {
          console.error(`[plugins] ${id}.previewPanels:`, e);
        }
      }
    }
    if (Array.isArray(rt.hotkeys)) {
      for (const hk of rt.hotkeys) {
        try {
          this.addHotkey({ ...hk, _plugin: id });
        } catch (e) {
          console.error(`[plugins] ${id}.hotkeys:`, e);
        }
      }
    }

    if (typeof rt.onInit === "function") {
      try {
        rt.onInit.call(rt);
      } catch (e) {
        console.error(`[plugins] ${id}.onInit:`, e);
      }
    }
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
    const disabled = this.getDisabledSet();
    const sections = [];
    for (const [id, rt] of this._registry) {
      if (disabled.has(id)) continue;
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

  // ═══ Бейджи в дереве проекта (языковые плагины) ═══
  // Плагин говорит: «для расширений X используй бейдж {label, cls}».
  // badgeFor(path) в core.js сначала спрашивает плагины, потом fallback.

  addFileBadge({ extensions, label, cls, icon, _plugin }) {
    if (!Array.isArray(extensions) || !extensions.length) return;
    if (!label) return;
    for (const ext of extensions) {
      this._fileBadgeControllers.set(String(ext).toLowerCase(), {
        label: String(label),
        cls: cls || "other",
        icon: icon || "",
        _plugin: _plugin || "",
      });
    }
    try {
      if (typeof renderFileList === "function") renderFileList();
    } catch {}
  },

  getFileBadge(ext) {
    const entry = this._fileBadgeControllers.get(String(ext).toLowerCase());
    if (!entry) return null;
    if (entry._plugin && this.getDisabledSet().has(entry._plugin)) return null;
    return entry;
  },

  // Хук «иконка файла по умолчанию» для расширений, не зарегистрированных
  // через addFileBadge. Плагин задаёт функцию ext->iconHTML; ядро (badgeFor)
  // использует её для неизвестных расширений. Возвращает null, если плагин-
  // владелец (file-icons) отключён или хук не задан.
  setFileIconFallback(fn) {
    this._fileIconFallback = typeof fn === "function" ? fn : null;
  },

  getFileIconFallback(ext) {
    if (!this._fileIconFallback) return null;
    if (this.getDisabledSet().has("file-icons")) return null;
    try {
      return this._fileIconFallback(String(ext || "").toLowerCase()) || null;
    } catch {
      return null;
    }
  },

  // Хук «иконка файла по ИМЕНИ файла» (плагин file-icons): special-case,
  // которые не выражаются одним расширением — package.json, package-lock.json,
  // LICENSE, README.md и т.п. Аргумент — basename в нижнем регистре.
  setFileIconByName(fn) {
    this._fileIconByName = typeof fn === "function" ? fn : null;
  },

  getFileIconByName(name) {
    if (!this._fileIconByName) return null;
    if (this.getDisabledSet().has("file-icons")) return null;
    try {
      return this._fileIconByName(String(name || "").toLowerCase()) || null;
    } catch {
      return null;
    }
  },

  // Хук «иконка папки по имени» (плагин file-icons): node_modules, js,
  // images, fonts, server, styles… Аргумент — имя папки в нижнем регистре.
  setFolderIcon(fn) {
    this._folderIcon = typeof fn === "function" ? fn : null;
  },

  getFolderIcon(name) {
    if (!this._folderIcon) return null;
    if (this.getDisabledSet().has("file-icons")) return null;
    try {
      return this._folderIcon(String(name || "").toLowerCase()) || null;
    } catch {
      return null;
    }
  },

  async onSectionActivate(section) {
    const rt = this.getPluginBySection(section);
    if (!rt) return;
    if (typeof rt.onActivate === "function") {
      try {
        await rt.onActivate.call(rt, window.AICH_pluginCtx || {});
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
        await rt.onDeactivate.call(rt, window.AICH_pluginCtx || {});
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
    if (!m) return;

    if (m.section) {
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
    }

    // Кнопка в топбаре (статическая в HTML, управляется манифестом).
    if (m.topbarButton) {
      const btn = document.getElementById(m.topbarButton);
      if (btn) btn.style.display = enabled ? "" : "none";
    }

    for (const [pid, ctrl] of this._panelControllers.entries()) {
      if (ctrl._plugin === m.id) {
        if (!enabled) {
          try {
            ctrl.close();
          } catch {}
          if (ctrl.btn) ctrl.btn.style.display = "none";
          if (ctrl.fullBtn) ctrl.fullBtn.style.display = "none";
        } else if (typeof ctrl.updateAvailability === "function") {
          try {
            ctrl.updateAvailability(
              typeof getActiveFile === "function" ? getActiveFile() : "",
            );
          } catch {}
        }
      }
    }

    for (const [tid, ctrl] of this._toolbarControllers.entries()) {
      if (ctrl._plugin === m.id) {
        if (!enabled) {
          ctrl.btn.style.display = "none";
        } else if (typeof ctrl.updateAvailability === "function") {
          try {
            ctrl.updateAvailability(
              typeof getActiveFile === "function" ? getActiveFile() : "",
            );
          } catch {}
        }
      }
    }

    for (const [sid, ctrl] of this._sidebarControllers.entries()) {
      if (ctrl._plugin === m.id) {
        if (ctrl.panel) ctrl.panel.style.display = enabled ? "" : "none";
        if (ctrl.resizer) ctrl.resizer.style.display = enabled ? "" : "none";
      }
    }
  },

  setPluginEnabled(id, enabled) {
    const m = this._manifests.find((x) => x.id === id);
    if (!m) return false;
    this._applyPluginVisibility(m, !!enabled);
    // Уведомление о переключении — БЕЗ фильтра disabled: выключенный плагин
    // должен получить событие, чтобы убрать свои следы из UI/редактора
    // (например, гуттер изменённых строк в CodeMirror).
    // ВАЖНО: Function.prototype.apply требует ВТОРОЙ аргумент массивом —
    // apply(rt, [id, enabled]), иначе TypeError «CreateListFromArrayLike».
    for (const [pid, rt] of this._registry) {
      if (typeof rt.onPluginToggled === "function") {
        try {
          rt.onPluginToggled.apply(rt, [id, !!enabled]);
        } catch (e) {
          console.error(`[plugins] ${pid}.onPluginToggled:`, e);
        }
      }
    }
    // ГАРАНТИЯ для гуттера «изменённые строки» (плагин git): при ВЫКЛЮЧЕНИИ
    // полоски обязанно исчезнуть, даже если хук плагина не сработал или его
    // async-цепочка вернулась позже. Дешёвая проверка по наличию маркеров.
    if (!enabled && id === "git") {
      try {
        window.cm?.instance?.setGitLines?.(null);
      } catch {}
    }
    // Симметричная гарантия ВКЛЮЧЕНИЯ: сразу обновить дерево и запросить
    // маркеры активной вкладки (повтор через 300 мс — страховка от гонок
    // холодного кэша статуса внутри самого refreshEditorGitMarkers).
    if (enabled && id === "git") {
      try {
        window.syncGitTreeHighlight?.();
      } catch {}
      try {
        window.refreshEditorGitMarkers?.();
      } catch {}
      setTimeout(() => {
        try {
          window.refreshEditorGitMarkers?.();
        } catch {}
      }, 300);
    }
    // Перерисовка дерева — сбросить POSSIBLE晚ние git-классы: рендер сам
    // проверяет живой гейт disabled (sidebar._gitColoringAllowed).
    try {
      if (typeof renderFileList === "function") renderFileList();
    } catch {}
    return true;
  },

  dispatch(eventName, ...args) {
    if (!eventName) return;
    const disabled = this.getDisabledSet();
    for (const [id, rt] of this._registry) {
      if (disabled.has(id)) continue;
      if (typeof rt[eventName] === "function") {
        try {
          rt[eventName].apply(rt, args);
        } catch (e) {
          console.error(`[plugins] ${id}.${eventName}:`, e);
        }
      }
    }
  },

  async reloadPlugin(id) {
    const m = this._manifests.find((x) => x.id === id);
    if (!m) return false;
    console.log("[plugins] reloading:", id);

    document
      .querySelectorAll(`link[data-plugin-id="${id}"]`)
      .forEach((el) => el.remove());
    document
      .querySelectorAll(`[data-plugin-id="${id}"]`)
      .forEach((el) => el.remove());

    for (const [tid, ctrl] of [...this._toolbarControllers.entries()]) {
      if (ctrl._plugin === id) {
        try {
          ctrl.btn && ctrl.btn.remove();
        } catch {}
        this._toolbarControllers.delete(tid);
      }
    }
    for (const [pid, ctrl] of [...this._panelControllers.entries()]) {
      if (ctrl._plugin === id) {
        try {
          ctrl.panel && ctrl.panel.remove();
          ctrl.btn && ctrl.btn.remove();
          ctrl.fullBtn && ctrl.fullBtn.remove();
          ctrl.resizer && ctrl.resizer.remove();
        } catch {}
        this._panelControllers.delete(pid);
      }
    }
    for (const [sid, ctrl] of [...this._sidebarControllers.entries()]) {
      if (ctrl._plugin === id) {
        try {
          ctrl.panel && ctrl.panel.remove();
          ctrl.resizer && ctrl.resizer.remove();
        } catch {}
        this._sidebarControllers.delete(sid);
      }
    }
    for (const [ext, entry] of [...this._fileBadgeControllers.entries()]) {
      if (entry._plugin === id) {
        this._fileBadgeControllers.delete(ext);
      }
    }
    this._hotkeys = this._hotkeys.filter((h) => h._plugin !== id);

    // Guard-флаги плагинов блокируют повторную навеску слушателей при
    // перезагрузке entry-скрипта (DOM уже удалён выше — старые
    // document-level слушатели висят на document/window, но их целевые
    // элементы пересоздаются _loadPlugin; сброс флагов позволяет
    // entry-скрипту навесить обработчики заново).
    for (const flag of [
      "__gitUIBound",
      "__terminalInited",
      "__logcatInited",
      "__searchUIBound",
    ]) {
      try {
        delete window[flag];
      } catch {}
    }

    this._registry.delete(id);

    const workspace = document.querySelector(".workspace");
    const rail = document.getElementById("rail");
    const settingsBtn = rail
      ? rail.querySelector('[data-section="settings"]')
      : null;
    try {
      await this._loadPlugin(m, workspace, rail, settingsBtn);
      const disabled = this.getDisabledSet().has(id);
      this._applyPluginVisibility(m, !disabled);
      // Если секция плагина сейчас активна — переносим класс видимости
      // на пересозданный DOM и повторно активируем runtime (иначе после
      // reload секция остаётся скрытой, а привязка не происходит).
      if (
        m.section &&
        typeof currentSection !== "undefined" &&
        currentSection === m.section
      ) {
        const sec = document.getElementById("section-" + m.section);
        if (sec) sec.classList.add("section-active");
        try {
          await this.onSectionActivate(m.section);
        } catch (e) {
          console.warn("[plugins] re-activate after reload:", e);
        }
      }
      try {
        if (typeof renderFileList === "function") renderFileList();
      } catch {}
      console.log("[plugins] reloaded:", id);
      return true;
    } catch (e) {
      console.error("[plugins] reload failed:", id, e);
      return false;
    }
  },

  addSidebarPanel({ id, title, render, collapsedByDefault, _plugin }) {
    if (!id) throw new Error("addSidebarPanel: id required");
    const sidebar = document.getElementById("projectSidebar");
    if (!sidebar) return null;
    if (document.getElementById("plugin-panel-" + id)) return null;

    const panel = document.createElement("div");
    panel.className =
      "plugin-sidebar-panel" + (collapsedByDefault ? " collapsed" : "");
    panel.id = "plugin-panel-" + id;
    panel.dataset.pluginId = _plugin || "";

    const header = document.createElement("div");
    header.className = "plugin-sidebar-panel-header";
    const arrow = document.createElement("span");
    arrow.className = "plugin-sidebar-panel-arrow";
    arrow.innerHTML = collapsedByDefault ? '<i class="ti ti-chevron-right"></i>' : '<i class="ti ti-chevron-down"></i>';
    const titleSpan = document.createElement("span");
    titleSpan.className = "plugin-sidebar-panel-title";
    titleSpan.textContent = title || id;
    header.appendChild(arrow);
    header.appendChild(titleSpan);

    const body = document.createElement("div");
    body.className = "plugin-sidebar-panel-body";

    panel.appendChild(header);
    panel.appendChild(body);

    header.addEventListener("click", () => {
      panel.classList.toggle("collapsed");
      arrow.innerHTML = panel.classList.contains("collapsed") ? '<i class="ti ti-chevron-right"></i>' : '<i class="ti ti-chevron-down"></i>';
    });

    // Вставляем в конец сайдбара — после файлового дерева.
    sidebar.appendChild(panel);

    if (typeof render === "function") {
      try {
        render(body, { panel, header });
      } catch (e) {
        body.innerHTML =
          '<div class="plugin-panel-error">Ошибка: ' +
          Utils.escapeHtml(e.message || e) +
          "</div>";
      }
    }

    const refs = { panel, header, body };

    this._sidebarControllers.set(id, {
      panel,
      header,
      body,
      _plugin: _plugin || "",
      get resizer() {
        return document.getElementById("plugin-" + id + "-resizer");
      },
    });

    return refs;
  },

  addEditorToolbarButton({
    id,
    icon,
    label,
    title,
    isAvailable,
    onClick,
    _plugin,
  }) {
    if (!id) throw new Error("addEditorToolbarButton: id required");
    const toolbar = document.getElementById("editorToolbar");
    if (!toolbar) return null;
    if (this._toolbarControllers.has(id)) return null;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "plugin-btn-" + id;
    btn.title = title || label || id;
    btn.dataset.pluginId = _plugin || "";
    btn.innerHTML =
      (icon ? `<span>${Utils.escapeHtml(icon)}</span>` : "") +
      (label ? (icon ? " " : "") + Utils.escapeHtml(label) : "");
    btn.style.display = "none";

    btn.addEventListener("click", () => {
      try {
        if (typeof onClick === "function") onClick();
      } catch (e) {
        console.error("[plugin toolbar]", id, e);
      }
    });

    const editorTitle = document.getElementById("editorTitle");
    if (editorTitle && editorTitle.parentElement === toolbar) {
      toolbar.insertBefore(btn, editorTitle);
    } else {
      toolbar.appendChild(btn);
    }

    const ctrl = {
      btn,
      isAvailable,
      onClick,
      _plugin,
      updateAvailability(path) {
        const avail =
          typeof isAvailable === "function" ? !!isAvailable(path) : true;
        btn.style.display = avail ? "" : "none";
      },
    };

    this._toolbarControllers.set(id, ctrl);

    if (typeof getActiveFile === "function") {
      ctrl.updateAvailability(getActiveFile());
    }

    return ctrl;
  },

  addEditorPreviewPanel({ id, title, isAvailable, render, _plugin }) {
    if (!id) throw new Error("addEditorPreviewPanel: id required");
    const editorBody = document.querySelector(".editor-body");
    if (!editorBody) {
      console.warn("[plugins] editor-body not found:", id);
      return null;
    }
    if (this._panelControllers.has(id)) return null;

    const panel = document.createElement("aside");
    panel.className = "plugin-preview-panel";
    panel.id = "plugin-preview-" + id;
    panel.dataset.pluginId = _plugin || "";
    panel.style.display = "none";

    const header = document.createElement("div");
    header.className = "plugin-preview-header";

    const titleSpan = document.createElement("span");
    titleSpan.className = "plugin-preview-title";
    titleSpan.innerHTML = title || id;

    const fullBtn = document.createElement("button");
    fullBtn.type = "button";
    fullBtn.id = "plugin-panel-fullbtn-" + id;
    fullBtn.dataset.pluginId = _plugin || "";
    fullBtn.className = "plugin-preview-fullwidth-btn";
    fullBtn.innerHTML = `<span>⛶</span>`;
    fullBtn.title = "Открыть предпросмотр на всю ширину";
    fullBtn.style.display = "none";

    const closeBtn = document.createElement("button");
    closeBtn.className = "plugin-preview-close";
    closeBtn.type = "button";
    closeBtn.title = "Закрыть предпросмотр";
    closeBtn.innerHTML = '<i class="ti ti-x"></i>';

    header.appendChild(titleSpan);
    header.appendChild(fullBtn);
    header.appendChild(closeBtn);

    const bodyEl = document.createElement("div");
    bodyEl.className = "plugin-preview-body";

    panel.appendChild(header);
    panel.appendChild(bodyEl);

    const resizer = document.createElement("div");
    resizer.className = "plugin-preview-resizer";
    resizer.id = "plugin-preview-resizer-" + id;
    resizer.dataset.pluginId = _plugin || "";
    resizer.title = "Перетащите, чтобы изменить ширину предпросмотра";
    resizer.style.display = "none";

    editorBody.appendChild(panel);
    editorBody.insertBefore(resizer, panel);

    const toolbar = document.getElementById("editorToolbar");
    let btn = null;
    if (toolbar) {
      const editorTitle = document.getElementById("editorTitle");
      const analyzeBtn = document.getElementById("selectionAnalyzeBtn");
      const insertBeforeEl =
        analyzeBtn && analyzeBtn.parentElement === toolbar
          ? analyzeBtn
          : editorTitle && editorTitle.parentElement === toolbar
            ? editorTitle
            : null;

      btn = document.createElement("button");
      btn.type = "button";
      btn.id = "plugin-panel-btn-" + id;
      btn.dataset.pluginId = _plugin || "";
      // title плагина может содержать HTML-иконку (<i class="ti ti-*"></i>) —
      // рендерим напрямую; для tooltip используем текстовую часть.
      const titleStr = String(title || id);
      btn.innerHTML = titleStr;
      btn.title = titleStr.replace(/<[^>]*>/g, "").trim();
      btn.style.display = "none";
      if (insertBeforeEl) toolbar.insertBefore(btn, insertBeforeEl);
      else toolbar.appendChild(btn);
    }

    let _savedWidth = null;

    const ctrl = {
      id,
      panel,
      bodyEl,
      btn,
      fullBtn,
      resizer,
      _plugin,
      _isAvailable: isAvailable,
      _render: render,
      _isFullWidth: false,
      _width: null,
      isOpen: () => panel.style.display !== "none",
      open() {
        panel.style.display = "";
        if (resizer) resizer.style.display = "";
        if (btn) btn.classList.add("active");
        // Кнопка «на всю ширину» видна сразу при открытии панели,
        // если предпросмотр доступен для текущего файла.
        if (fullBtn) {
          const avail =
            typeof isAvailable === "function"
              ? !!isAvailable(
                  typeof getActiveFile === "function" ? getActiveFile() : "",
                )
              : true;
          fullBtn.style.display = avail ? "" : "none";
        }
        if (!ctrl._isFullWidth && ctrl._width) {
          panel.style.width = ctrl._width + "px";
        }
        ctrl.render();
      },
      close() {
        if (ctrl._isFullWidth) ctrl.exitFullWidth();
        panel.style.display = "none";
        if (resizer) resizer.style.display = "none";
        if (btn) btn.classList.remove("active");
        if (fullBtn) fullBtn.style.display = "none";
      },
      toggle() {
        if (ctrl.isOpen()) ctrl.close();
        else ctrl.open();
      },
      enterFullWidth() {
        if (!ctrl.isOpen()) ctrl.open();
        for (const [, other] of window.AICH.plugins._panelControllers) {
          if (
            other &&
            other !== ctrl &&
            other._isFullWidth &&
            typeof other.exitFullWidth === "function"
          ) {
            try {
              other.exitFullWidth();
            } catch {}
          }
        }
        if (!ctrl._isFullWidth) {
          _savedWidth = panel.style.width || "";
          ctrl._isFullWidth = true;
          panel.classList.add("plugin-preview-fullwidth");
          if (editorBody) editorBody.classList.add("preview-fullwidth-active");
          if (fullBtn) {
            fullBtn.classList.add("active");
            fullBtn.title = "Вернуть обычную ширину предпросмотра";
          }
          if (
            window.cm &&
            window.cm.instance &&
            typeof window.cm.instance.requestMeasure === "function"
          ) {
            window.cm.instance.requestMeasure();
          }
        }
      },
      exitFullWidth() {
        if (!ctrl._isFullWidth) return;
        ctrl._isFullWidth = false;
        panel.classList.remove("plugin-preview-fullwidth");
        if (editorBody) editorBody.classList.remove("preview-fullwidth-active");
        if (_savedWidth) panel.style.width = _savedWidth;
        else if (ctrl._width) panel.style.width = ctrl._width + "px";
        else panel.style.width = "";
        _savedWidth = null;
        if (fullBtn) {
          fullBtn.classList.remove("active");
          fullBtn.title = "Открыть предпросмотр на всю ширину";
        }
        if (
          window.cm &&
          window.cm.instance &&
          typeof window.cm.instance.requestMeasure === "function"
        ) {
          window.cm.instance.requestMeasure();
        }
      },
      toggleFullWidth() {
        if (ctrl._isFullWidth) ctrl.exitFullWidth();
        else ctrl.enterFullWidth();
      },
      render() {
        if (!ctrl.isOpen()) return;
        const path = typeof getActiveFile === "function" ? getActiveFile() : "";
        if (typeof isAvailable === "function" && !isAvailable(path)) {
          ctrl.close();
          return;
        }
        const content =
          typeof getEditorValue === "function" ? getEditorValue() : "";
        try {
          if (typeof render === "function") {
            render(bodyEl, { path, content, ctrl });
          }
        } catch (e) {
          bodyEl.innerHTML =
            '<div class="xml-preview-error">Ошибка: ' +
            Utils.escapeHtml(e.message || e) +
            "</div>";
        }
      },
      updateAvailability(path) {
        const avail =
          typeof isAvailable === "function" ? !!isAvailable(path) : true;
        if (btn) btn.style.display = avail ? "" : "none";
        // Кнопка «на всю ширину» живёт в шапке панели и видна только когда
        // панель открыта и предпросмотр доступен.
        if (fullBtn)
          fullBtn.style.display = avail && ctrl.isOpen() ? "" : "none";
        if (!avail && ctrl.isOpen()) ctrl.close();
        else if (avail && ctrl.isOpen()) ctrl.render();
      },
    };

    closeBtn.addEventListener("click", () => ctrl.close());
    if (btn) btn.addEventListener("click", () => ctrl.toggle());
    if (fullBtn)
      fullBtn.addEventListener("click", () => ctrl.toggleFullWidth());

    resizer.addEventListener("mousedown", (e) => {
      if (!ctrl.isOpen() || ctrl._isFullWidth) return;
      if (e.button !== 0) return;
      e.preventDefault();

      const startX = e.clientX;
      const startWidth = panel.getBoundingClientRect().width;
      const minWidth = 220;
      const minEditor = 200;

      const onMove = (ev) => {
        const dx = startX - ev.clientX;
        let newWidth = startWidth + dx;
        const maxWidth = Math.max(minWidth, editorBody.clientWidth - minEditor);
        newWidth = Math.max(minWidth, Math.min(maxWidth, newWidth));
        panel.style.width = newWidth + "px";
        ctrl._width = newWidth;
        if (
          window.cm &&
          window.cm.instance &&
          typeof window.cm.instance.requestMeasure === "function"
        ) {
          window.cm.instance.requestMeasure();
        }
      };

      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.classList.remove("plugin-preview-resizing");
        if (
          window.cm &&
          window.cm.instance &&
          typeof window.cm.instance.requestMeasure === "function"
        ) {
          window.cm.instance.requestMeasure();
        }
      };

      document.body.classList.add("plugin-preview-resizing");
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });

    this._panelControllers.set(id, ctrl);

    if (typeof getActiveFile === "function") {
      ctrl.updateAvailability(getActiveFile());
    }

    return ctrl;
  },

  addHotkey({ key, ctrlKey, shiftKey, altKey, action, description, _plugin }) {
    if (!key || typeof action !== "function") {
      console.warn("[plugins] addHotkey: key and action required");
      return;
    }
    this._hotkeys.push({
      key: String(key).toLowerCase(),
      ctrlKey: !!ctrlKey,
      shiftKey: !!shiftKey,
      altKey: !!altKey,
      action,
      description: description || "",
      _plugin: _plugin || "",
    });
    this._bindHotkeys();
  },

  _bindHotkeys() {
    if (this._hotkeysBound) return;
    this._hotkeysBound = true;
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
          if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return;
        }
        const ctrl = e.ctrlKey || e.metaKey;
        const shift = e.shiftKey;
        const alt = e.altKey;
        const k = (e.key || "").toLowerCase();

        for (const hk of this._hotkeys) {
          const matchCtrl = hk.ctrlKey ? ctrl : !ctrl;
          const matchShift = hk.shiftKey ? shift : !shift;
          const matchAlt = hk.altKey ? alt : !alt;
          const matchKey = hk.key === k;
          if (matchCtrl && matchShift && matchAlt && matchKey) {
            try {
              hk.action(e);
            } catch (err) {
              console.error("[plugins] hotkey:", hk._plugin, err);
            }
            return;
          }
        }
      },
      true,
    );
  },
};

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
