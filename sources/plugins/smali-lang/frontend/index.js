// sources/plugins/smali-lang/frontend/index.js
// Языковой плагин Smali.
// Отвечает за всё, что касается smali как языка:
//   1) hljs-язык (подсветка в чате / markdown)
//   2) бейдж в дереве проекта (S / цвет smali)
//   3) панель «Структура» в редакторе
//   4) CodeMirror-язык (подсветка в редакторе) — через AICH_editor.registerLanguage

(function () {
  "use strict";

  // ═══════════════════════════════════════════════════════════════
  // 1. hljs-язык (регистрируется синхронно — hljs уже загружен)
  // ═══════════════════════════════════════════════════════════════

  const SMALI_INSTR =
    "nop move move/from16 move/16 move-wide move-wide/from16 move-wide/16 " +
    "move-object move-object/from16 move-object/16 move-result move-result-wide move-result-object " +
    "move-exception return return-void return-wide return-object const const/4 const/16 const/high16 " +
    "const-wide const-wide/16 const-wide/32 const-wide/high16 const-string const-string/jumbo " +
    "const-class const-method-handle const-method-type monitor-enter monitor-exit check-cast instance-of " +
    "array-length new-instance new-array filled-new-array filled-new-array/range fill-array-data throw " +
    "goto goto/16 goto/32 packed-switch sparse-switch cmpl-float cmpg-float cmpl-double cmpg-double " +
    "cmp-long if-eq if-ne if-lt if-ge if-gt if-le if-eqz if-nez if-ltz if-gez if-gtz if-lez " +
    "aget aget-wide aget-object aget-boolean aget-byte aget-char aget-short " +
    "aput aput-wide aput-object aput-boolean aput-byte aput-char aput-short " +
    "iget iget-wide iget-object iget-boolean iget-byte iget-char iget-short " +
    "iput iput-wide iput-object iput-boolean iput-byte iput-char iput-short " +
    "sget sget-wide sget-object sget-boolean sget-byte sget-char sget-short " +
    "sput sput-wide sput-object sput-boolean sput-byte sput-char sput-short " +
    "invoke-virtual invoke-super invoke-direct invoke-static invoke-interface " +
    "invoke-virtual/range invoke-super/range invoke-direct/range invoke-static/range invoke-interface/range " +
    "invoke-custom invoke-polymorphic invoke-polymorphic/range " +
    "neg-int not-int neg-long not-long neg-float neg-double " +
    "int-to-long int-to-float int-to-double long-to-int long-to-float long-to-double " +
    "float-to-int float-to-long float-to-double double-to-int double-to-long double-to-float " +
    "int-to-byte int-to-char int-to-short " +
    "add-int add-long add-float add-double sub-int sub-long sub-float sub-double " +
    "mul-int mul-long mul-float mul-double div-int div-long div-float div-double " +
    "rem-int rem-long rem-float rem-double and-int and-long or-int or-long xor-int xor-long " +
    "shl-int shl-long shr-int shr-long ushr-int ushr-long " +
    "add-int/2addr add-long/2addr add-float/2addr add-double/2addr " +
    "sub-int/2addr sub-long/2addr sub-float/2addr sub-double/2addr " +
    "mul-int/2addr mul-long/2addr mul-float/2addr mul-double/2addr " +
    "div-int/2addr div-long/2addr div-float/2addr div-double/2addr " +
    "rem-int/2addr rem-long/2addr rem-float/2addr rem-double/2addr " +
    "and-int/2addr and-long/2addr or-int/2addr or-long/2addr xor-int/2addr xor-long/2addr " +
    "shl-int/2addr shl-long/2addr shr-int/2addr shr-long/2addr ushr-int/2addr ushr-long/2addr " +
    "add-int/lit16 add-int/lit8 rsub-int rsub-int/lit8 " +
    "mul-int/lit16 mul-int/lit8 div-int/lit16 div-int/lit8 rem-int/lit16 rem-int/lit8 " +
    "and-int/lit16 and-int/lit8 or-int/lit16 or-int/lit8 xor-int/lit16 xor-int/lit8 " +
    "shl-int/lit8 shr-int/lit8 ushr-int/lit8";

  try {
    if (window.hljs && !hljs.getLanguage("smali")) {
      hljs.registerLanguage("smali", function () {
        return {
          name: "Smali",
          aliases: ["dalvik"],
          case_insensitive: false,
          keywords: SMALI_INSTR,
          contains: [
            hljs.COMMENT("#", "$"),
            { className: "string", begin: '"', end: '"', illegal: "\\n" },
            { className: "meta", begin: /^[ \t]*\.[a-zA-Z][a-zA-Z0-9_]*/ },
            { className: "symbol", begin: /:[a-zA-Z_][a-zA-Z0-9_]*/ },
            { className: "type", begin: /L[a-zA-Z0-9_/$]+;/ },
            {
              className: "number",
              variants: [
                { begin: /\b-?0x[0-9a-fA-F]+[LlSsTt]?\b/ },
                { begin: /\b-?\d+\.\d+([eE][+-]?\d+)?[fFdD]?\b/ },
                { begin: /\b-?\d+[LlSsTt]?\b/ },
              ],
            },
            { className: "variable", begin: /\b[vp]\d+\b/ },
          ],
        };
      });
    }
  } catch (e) {
    console.error("[smali-lang] hljs register:", e);
  }

  // ═══════════════════════════════════════════════════════════════
  // 2. Бейдж в дереве проекта (буква «S», класс .badge.smali)
  // ═══════════════════════════════════════════════════════════════

  try {
    window.AICH?.plugins?.addFileBadge?.({
      extensions: [".smali"],
      label: "S",
      cls: "smali",
      _plugin: "smali-lang",
    });
  } catch (e) {
    console.error("[smali-lang] addFileBadge:", e);
  }

  // ═══════════════════════════════════════════════════════════════
  // 3. Парсер структуры + панель предпросмотра
  // ═══════════════════════════════════════════════════════════════

  let _ctrl = null;
  let _debounce = null;
  let _lastContent = null;
  let _lastPath = null;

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
        // Access — только ключевые слова модификаторов (1–3 токена).
        // Прежний жадный ([^\s]+(?:\s+[^\s]+)*)\s захватывал имя поля в access.
        const accessMatch = t.match(
          /\.field\s+((?:public|private|protected|static|final|transient|synthetic)(?:\s+(?:public|private|protected|static|final|transient|synthetic))*)/,
        );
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
          console.error("[smali-lang] render:", e);
        }
      }
    }, 400);
  }

  // ═══════════════════════════════════════════════════════════════
  // 4. Панель предпросмотра + CodeMirror-язык
  // ═══════════════════════════════════════════════════════════════

  async function buildCodeMirrorLanguage() {
    try {
      // CodeMirror берём из уже загруженного ядра
      // (window.AICH_editor), а не с CDN esm.sh. Ядро грузит
      // sources/js/editor-codemirror.js как module-скрипт и регистрирует
      // StreamLanguage в window.AICH_editor.
      const StreamLanguage =
        window.AICH_editor && window.AICH_editor.StreamLanguage;
      if (!StreamLanguage) {
        throw new Error("AICH_editor.StreamLanguage недоступен");
      }
      const instrSet = new Set(SMALI_INSTR.split(/\s+/).filter(Boolean));

      return StreamLanguage.define({
        name: "smali",
        startState: () => ({}),
        token(stream) {
          if (stream.eatSpace()) return null;

          if (stream.peek() === "#") {
            stream.skipToEnd();
            return "comment";
          }

          if (stream.peek() === '"') {
            stream.next();
            let escaped = false;
            while (!stream.eol()) {
              const ch = stream.next();
              if (escaped) {
                escaped = false;
                continue;
              }
              if (ch === "\\") {
                escaped = true;
                continue;
              }
              if (ch === '"') break;
            }
            return "string";
          }

          if (stream.peek() === ".") {
            const before = stream.string.slice(0, stream.pos);
            if (/^\s*$/.test(before)) {
              stream.next();
              stream.match(/^[a-zA-Z][a-zA-Z0-9_]*/);
              return "keyword";
            }
          }

          if (stream.peek() === "L") {
            stream.next();
            while (!stream.eol()) {
              const ch = stream.next();
              if (ch === ";") break;
              if (!/[a-zA-Z0-9_/$]/.test(ch)) {
                stream.backUp(1);
                break;
              }
            }
            return "typeName";
          }

          if (stream.peek() === ":") {
            stream.next();
            stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
            return "labelName";
          }

          if (stream.match(/^[vp]\d+/)) return "variableName";

          if (stream.match(/^-?0x[0-9a-fA-F]+[LlSsTt]?/)) return "number";
          if (stream.match(/^-?\d+\.\d+([eE][+-]?\d+)?[fFdD]?/))
            return "number";
          if (stream.match(/^-?\d+[LlSsTt]?/)) return "number";

          if (/[a-zA-Z_]/.test(stream.peek() || "")) {
            const word = stream.match(/^[a-zA-Z_][-a-zA-Z0-9_/]*/);
            const tokenStr = typeof word === "string" ? word : word && word[0];
            if (tokenStr && instrSet.has(tokenStr)) {
              return "keyword";
            }
            return null;
          }

          stream.next();
          return null;
        },
      });
    } catch (e) {
      console.error("[smali-lang] CodeMirror language build:", e);
      return null;
    }
  }

  function init() {
    if (!window.AICH || !window.AICH.plugins) return;

    // Панель предпросмотра «Структура»
    if (typeof window.AICH.plugins.addEditorPreviewPanel === "function") {
      _ctrl = window.AICH.plugins.addEditorPreviewPanel({
        id: "smali-structure",
        title: '<i class="ti ti-clipboard"></i> Структура',
        isAvailable: isSmaliPath,
        render: renderBody,
        _plugin: "smali-lang",
      });
    }

    // CodeMirror-язык
    buildCodeMirrorLanguage().then((smaliLanguage) => {
      if (!smaliLanguage) return;

      const register = () => {
        if (window.AICH_editor) {
          window.AICH_editor.registerLanguage({
            extensions: [".smali"],
            getLanguage: () => smaliLanguage,
          });
        } else {
          document.addEventListener(
            "aich-editor-ready",
            () => {
              window.AICH_editor.registerLanguage({
                extensions: [".smali"],
                getLanguage: () => smaliLanguage,
              });
            },
            { once: true },
          );
        }
      };
      register();
    });

    // Хуки для панели
    window.AICH.plugins.register("smali-lang", {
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

  try {
    init();
  } catch (e) {
    console.error("[smali-lang] init:", e);
  }
})();
