// sources/plugins/smali-structure/frontend/index.js
// Плагин Smali Structure — структура .smali файла в боковой панели редактора.
// Использует addEditorPreviewPanel API (как xml-preview / md-preview).

(function () {
  "use strict";

  let _ctrl = null;
  let _debounce = null;
  let _lastContent = null;
  let _lastPath = null;

  // ─── Парсер Smali-структуры ───

  function parseSmaliStructure(content) {
    const lines = content.split("\n");
    const result = {
      class: null,
      superClass: null,
      implements: [],
      fields: [],
      methods: [],
    };
    let currentMethod = null;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t) continue;
      if (t.startsWith(".class")) {
        const m = t.match(/L[^;\s]+;/);
        if (m && m[0]) result.class = m[0];
      } else if (t.startsWith(".super")) {
        const m = t.match(/L[^;\s]+;/);
        if (m && m[0]) result.superClass = m[0];
      } else if (t.startsWith(".implements")) {
        const m = t.match(/L[^;\s]+;/);
        if (m && m[0]) result.implements.push(m[0]);
      } else if (t.startsWith(".field")) {
        const m = t.match(/\.field[^(]*?([a-zA-Z_][a-zA-Z0-9_$]*):/);
        const typeMatch = t.match(/:\s*(\S+)/);
        const accessMatch = t.match(/\.field\s+([^\s]+(?:\s+[^\s]+)*)\s/);
        if (m && m[1])
          result.fields.push({
            name: m[1],
            type: typeMatch && typeMatch[1] ? typeMatch[1] : "",
            access: accessMatch && accessMatch[1] ? accessMatch[1] : "",
            line: i + 1,
          });
      } else if (t.startsWith(".method")) {
        const m = t.match(
          /\.method\s+(?:[a-zA-Z]+\s+)*([^\s(]+)(\([^)]*\)[^\s]*)/,
        );
        currentMethod = {
          name: m && m[1] ? m[1] : t.replace(".method", "").trim(),
          signature: m && m[2] ? m[2] : "",
          startLine: i + 1,
          endLine: i + 1,
        };
      } else if (t.startsWith(".end method") && currentMethod) {
        currentMethod.endLine = i + 1;
        result.methods.push(currentMethod);
        currentMethod = null;
      }
    }
    if (currentMethod) {
      currentMethod.endLine = lines.length;
      result.methods.push(currentMethod);
    }
    return result;
  }

  // ─── Рендер ───

  function renderBody(container, { path, content }) {
    if (content === _lastContent && path === _lastPath) return;
    _lastContent = content;
    _lastPath = path;

    container.innerHTML = "";

    if (!content || !content.trim()) {
      const empty = document.createElement("div");
      empty.className = "smali-structure-empty";
      empty.textContent = "Файл пуст";
      container.appendChild(empty);
      return;
    }

    const structure = parseSmaliStructure(content);
    const wrap = document.createElement("div");
    wrap.className = "smali-structure";

    if (
      structure.class ||
      structure.superClass ||
      structure.implements.length
    ) {
      const sec = document.createElement("div");
      sec.className = "smali-structure-section";
      const h = document.createElement("h4");
      h.textContent = "Класс";
      sec.appendChild(h);
      if (structure.class) {
        const d = document.createElement("div");
        d.className = "smali-structure-classname";
        d.textContent = structure.class;
        sec.appendChild(d);
      }
      if (structure.superClass) {
        const d = document.createElement("div");
        d.className = "smali-structure-classname muted";
        d.textContent = "extends " + structure.superClass;
        sec.appendChild(d);
      }
      for (const imp of structure.implements) {
        const d = document.createElement("div");
        d.className = "smali-structure-classname muted";
        d.textContent = "implements " + imp;
        sec.appendChild(d);
      }
      wrap.appendChild(sec);
    }

    if (structure.fields.length) {
      const sec = document.createElement("div");
      sec.className = "smali-structure-section";
      const h = document.createElement("h4");
      h.textContent = `Поля (${structure.fields.length})`;
      sec.appendChild(h);
      for (const f of structure.fields) {
        const item = document.createElement("div");
        item.className = "smali-structure-item";
        item.innerHTML = `<span class="line-num">${f.line}</span>${Utils.escapeHtml(f.name)} : ${Utils.escapeHtml(f.type)}`;
        item.title = `Строка ${f.line}: ${f.name} : ${f.type}`;
        item.onclick = () => {
          if (typeof scrollEditorToLine === "function") {
            scrollEditorToLine(f.line);
          }
        };
        sec.appendChild(item);
      }
      wrap.appendChild(sec);
    }

    if (structure.methods.length) {
      const sec = document.createElement("div");
      sec.className = "smali-structure-section";
      const h = document.createElement("h4");
      h.textContent = `Методы (${structure.methods.length})`;
      sec.appendChild(h);
      for (const m of structure.methods) {
        const item = document.createElement("div");
        item.className = "smali-structure-item";
        item.innerHTML = `<span class="line-num">${m.startLine}</span>${Utils.escapeHtml(m.name)}${Utils.escapeHtml(m.signature)}`;
        item.title = `Строка ${m.startLine}: ${m.name}${m.signature}`;
        item.onclick = () => {
          if (typeof scrollEditorToLine === "function") {
            scrollEditorToLine(m.startLine);
          }
        };
        sec.appendChild(item);
      }
      wrap.appendChild(sec);
    }

    if (!wrap.children.length) {
      const empty = document.createElement("div");
      empty.className = "smali-structure-empty";
      empty.textContent = "Не удалось разобрать структуру";
      wrap.appendChild(empty);
    }

    container.appendChild(wrap);
  }

  function isSmaliPath(path) {
    return /\.smali$/i.test(path || "");
  }

  function scheduleRender() {
    if (!_ctrl || !_ctrl.isOpen()) return;
    if (_debounce) clearTimeout(_debounce);
    _debounce = setTimeout(() => {
      _debounce = null;
      if (_ctrl && _ctrl.isOpen()) {
        try {
          _ctrl.render();
        } catch (e) {
          console.error("[smali-structure] render:", e);
        }
      }
    }, 400);
  }

  function init() {
    if (!window.AICH || !window.AICH.plugins) return;
    if (typeof window.AICH.plugins.addEditorPreviewPanel !== "function") {
      console.warn("[smali-structure] addEditorPreviewPanel API missing");
      return;
    }

    _ctrl = window.AICH.plugins.addEditorPreviewPanel({
      id: "smali-structure",
      title: "📋 Структура",
      isAvailable: isSmaliPath,
      render: renderBody,
      _plugin: "smali-structure",
    });

    if (_ctrl) {
      window.AICH.plugins.register("smali-structure", {
        onTabChanged(path) {
          _lastContent = null;
          _lastPath = null;
          if (_ctrl) _ctrl.updateAvailability(path);
        },
        onEditorContentChanged() {
          scheduleRender();
        },
        onEditorReady() {
          if (_ctrl)
            _ctrl.updateAvailability(
              typeof getActiveFile === "function" ? getActiveFile() : "",
            );
        },
        onEditorPreviewClose() {
          if (_ctrl) _ctrl.close();
        },
      });
    }
  }

  try {
    init();
  } catch (e) {
    console.error("[smali-structure] init:", e);
  }
})();
