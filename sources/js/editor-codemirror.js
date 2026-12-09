// sources/js/editor-codemirror.js
// Модуль CodeMirror 6. Грузится через ESM с esm.sh.
// Если сеть/сервис недоступны — приложение остаётся на textarea (fallback).

import { basicSetup, EditorView } from "https://esm.sh/codemirror@6.0.1";
import {
  EditorState,
  Compartment,
} from "https://esm.sh/@codemirror/state@6.4.1";
import { keymap } from "https://esm.sh/@codemirror/view@6.28.0";
import {
  defaultKeymap,
  indentWithTab,
} from "https://esm.sh/@codemirror/commands@6.5.0";
import { oneDark } from "https://esm.sh/@codemirror/theme-one-dark@6.1.2";
import { StreamLanguage } from "https://esm.sh/@codemirror/language@6.10.2";
import { javascript } from "https://esm.sh/@codemirror/lang-javascript@6.2.2";
import { python } from "https://esm.sh/@codemirror/lang-python@6.1.6";
import { html } from "https://esm.sh/@codemirror/lang-html@6.4.9";
import { css } from "https://esm.sh/@codemirror/lang-css@6.2.1";
import { json } from "https://esm.sh/@codemirror/lang-json@6.0.1";
import { java } from "https://esm.sh/@codemirror/lang-java@6.0.1";
import { cpp } from "https://esm.sh/@codemirror/lang-cpp@6.0.2";
import { rust } from "https://esm.sh/@codemirror/lang-rust@6.0.1";
import { go } from "https://esm.sh/@codemirror/lang-go@6.0.1";
import { markdown } from "https://esm.sh/@codemirror/lang-markdown@6.2.5";
import { xml } from "https://esm.sh/@codemirror/lang-xml@6.1.0";

// ---------- Smali (минимальный stream-парсер) ----------
const smaliLang = StreamLanguage.define({
  name: "smali",
  token(stream) {
    if (stream.match(/^#.*/)) return "comment";
    if (stream.match(/^"[^"]*"/)) return "string";
    if (stream.match(/^L[a-zA-Z0-9_/$]+;/)) return "typeName";
    if (stream.match(/^:[a-zA-Z0-9_]+/)) return "labelName";
    if (stream.match(/^\.[a-zA-Z0-9_]+/)) return "meta";
    if (stream.match(/^-?0x[0-9a-fA-F]+[LlSsTt]?/)) return "number";
    if (stream.match(/^-?\d+(\.\d+)?[LlSsTtFfDd]?/)) return "number";
    if (stream.match(/^[vp]\d+/)) return "variableName";
    if (
      stream.match(
        /^(invoke-static|invoke-virtual|invoke-direct|invoke-super|invoke-interface|invoke-custom|invoke-polymorphic|const-wide\/32|const-wide\/16|const-wide\/high16|const-wide|const-string\/jumbo|const-string|const\/4|const\/16|const\/high16|const|move-result-wide|move-result-object|move-result|move-object\/from16|move-object\/16|move-object|move\/from16|move\/16|move-wide\/from16|move-wide\/16|move-wide|move-exception|move|return-void|return-wide|return-object|return|new-instance|new-array|filled-new-array|check-cast|instance-of|iget-wide|iget-object|iget-boolean|iget-byte|iget-char|iget-short|iget|iput-wide|iput-object|iput-boolean|iput-byte|iput-char|iput-short|iput|sget-wide|sget-object|sget-boolean|sget-byte|sget-char|sget-short|sget|sput-wide|sput-object|sput-boolean|sput-byte|sput-char|sput-short|sput|if-eqz|if-nez|if-ltz|if-gez|if-gtz|if-lez|if-eq|if-ne|if-lt|if-ge|if-gt|if-le|goto\/32|goto\/16|goto|packed-switch|sparse-switch|throw|array-length|monitor-enter|monitor-exit|nop)/,
      )
    )
      return "keyword";
    stream.next();
    return null;
  },
});

// ---------- Выбор языка по расширению ----------
function langForFile(path) {
  if (!path) return [];
  const ext = path.split(".").pop().toLowerCase();
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return javascript({ jsx: true });
    case "ts":
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "py":
      return python();
    case "html":
    case "htm":
      return html();
    case "css":
    case "scss":
    case "sass":
    case "less":
      return css();
    case "json":
      return json();
    case "java":
      return java();
    case "cpp":
    case "cc":
    case "c":
    case "h":
    case "hpp":
      return cpp();
    case "rs":
      return rust();
    case "go":
      return go();
    case "md":
    case "markdown":
      return markdown();
    case "xml":
      return xml();
    case "smali":
      return smaliLang;
    default:
      return [];
  }
}

// ---------- CMEditor ----------
const langCompartment = new Compartment();

class CMEditor {
  constructor(parentEl, opts = {}) {
    this.parentEl = parentEl;
    this.onChange = opts.onChange || (() => {});
    this.onCursor = opts.onCursor || (() => {});
    this._suppress = false;
    this.view = null;
  }

  mount(initialText = "", initialPath = "") {
    const self = this;
    const state = EditorState.create({
      doc: initialText,
      extensions: [
        basicSetup,
        oneDark,
        keymap.of([...defaultKeymap, indentWithTab]),
        langCompartment.of(langForFile(initialPath)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !self._suppress) self.onChange();
          if (update.selectionSet) self.onCursor();
        }),
        EditorView.theme({
          "&": { height: "100%", fontSize: "13px" },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "Consolas, 'Courier New', monospace",
          },
        }),
      ],
    });
    this.view = new EditorView({ state, parent: this.parentEl });
  }

  getValue() {
    return this.view ? this.view.state.doc.toString() : "";
  }

  setValue(v) {
    if (!this.view) return;
    this._suppress = true;
    this.view.dispatch({
      changes: {
        from: 0,
        to: this.view.state.doc.length,
        insert: String(v ?? ""),
      },
    });
    this._suppress = false;
  }

  setLanguage(path) {
    if (!this.view) return;
    try {
      this.view.dispatch({
        effects: langCompartment.reconfigure(langForFile(path)),
      });
    } catch (e) {
      console.warn("CM setLanguage failed:", e);
    }
  }

  getSelection() {
    if (!this.view) return { text: "", from: 0, to: 0 };
    const { from, to } = this.view.state.selection.main;
    return { text: this.view.state.sliceDoc(from, to), from, to };
  }

  getSelectionLineRange() {
    if (!this.view) return { startLine: 1, endLine: 1 };
    const { from, to } = this.view.state.selection.main;
    const doc = this.view.state.doc;
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;
    return { startLine, endLine };
  }

  scrollToLine(line) {
    if (!this.view) return;
    const doc = this.view.state.doc;
    if (line < 1 || line > doc.lines) return;
    const lineInfo = doc.line(line);
    this.view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
    this.view.focus();
  }

  setCursor(pos) {
    if (!this.view) return;
    try {
      this.view.dispatch({ selection: { anchor: pos } });
    } catch {}
  }

  getCursor() {
    if (!this.view) return 0;
    return this.view.state.selection.main.head;
  }

  focus() {
    if (this.view) this.view.focus();
  }

  requestMeasure() {
    if (this.view) this.view.requestMeasure();
  }
}

// ---------- Публичный API на window ----------
window.cm = {
  loaded: true,
  instance: null,
  create(parentEl, opts) {
    const ed = new CMEditor(parentEl, opts);
    ed.mount(opts.initialText || "", opts.initialPath || "");
    window.cm.instance = ed;
    return ed;
  },
  EditorView,
  EditorState,
};

// Сообщаем main.js, что CM готов
if (typeof window.onCmLoaded === "function") {
  try {
    window.onCmLoaded();
  } catch (e) {
    console.error(e);
  }
}
