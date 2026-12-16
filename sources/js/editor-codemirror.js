// sources/js/editor-codemirror.js
// CodeMirror 6 с подсветкой синтаксиса. Загружается как ESM.
// Bare specifiers @codemirror/* разрешаются через <script type="importmap"> в index.html.
// Поддерживает тёмную и светлую темы (переключение через setThemeMode).

import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
} from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
  foldKeymap,
  indentUnit,
  StreamLanguage,
  HighlightStyle,
} from "@codemirror/language";
import {
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";

import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { rust } from "@codemirror/lang-rust";
import { go } from "@codemirror/lang-go";
import { xml } from "@codemirror/lang-xml";
import { markdown } from "@codemirror/lang-markdown";
import { sql } from "@codemirror/lang-sql";
import { php } from "@codemirror/lang-php";

// ─── Smali (StreamLanguage) ───
function getSmaliInstructions() {
  try {
    const def = window.hljs?.getLanguage?.("smali");
    const kw = def?.keywords;
    const s = typeof kw === "string" ? kw : kw?.keyword || "";
    return new Set(s.split(/\s+/).filter(Boolean));
  } catch {
    return new Set();
  }
}
const SMALI_INSTR = getSmaliInstructions();

const smaliLanguage = StreamLanguage.define({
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
    if (stream.match(/^-?\d+\.\d+([eE][+-]?\d+)?[fFdD]?/)) return "number";
    if (stream.match(/^-?\d+[LlSsTt]?/)) return "number";

    if (/[a-zA-Z_]/.test(stream.peek() || "")) {
      const word = stream.match(/^[a-zA-Z_][-a-zA-Z0-9_/]*/);
      if (word && SMALI_INSTR.has(typeof word === "string" ? word : word[0])) {
        return "keyword";
      }
      return null;
    }

    stream.next();
    return null;
  },
});

function getLanguageForPath(path) {
  const dot = (path || "").lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  switch (ext) {
    case ".smali":
      return smaliLanguage;
    case ".js":
    case ".mjs":
    case ".cjs":
      return javascript();
    case ".jsx":
      return javascript({ jsx: true });
    case ".ts":
      return javascript({ typescript: true });
    case ".tsx":
      return javascript({ typescript: true, jsx: true });
    case ".html":
    case ".htm":
      return html();
    case ".css":
    case ".scss":
    case ".sass":
    case ".less":
      return css();
    case ".json":
      return json();
    case ".py":
      return python();
    case ".java":
      return java();
    case ".c":
    case ".h":
    case ".cpp":
    case ".cc":
    case ".hpp":
      return cpp();
    case ".rs":
      return rust();
    case ".go":
      return go();
    case ".xml":
    case ".svg":
      return xml();
    case ".md":
    case ".markdown":
      return markdown();
    case ".sql":
      return sql();
    case ".php":
      return php();
    default:
      return [];
  }
}

// ─── Локализация панели поиска (Ctrl+F) ───
const cmPhrases = EditorState.phrases.of({
  Find: "Найти",
  Replace: "Заменить",
  next: "Следующее",
  previous: "Предыдущее",
  all: "Все",
  "match case": "Учёт регистра",
  regexp: "Regex",
  "by word": "Слово целиком",
  replace: "Заменить",
  "replace all": "Заменить всё",
  close: "Закрыть",
  "current match": "Текущее",
  "replaced $ matches": "Заменено: $",
  "replaced match on line $": "Заменено в строке $",
  "on line": "в строке",
});

// ─── Палитра VS Code Dark+ (тёмная) ───
const vsCodeHighlight = HighlightStyle.define([
  { tag: t.comment, color: "#7ea86c", fontStyle: "italic" },
  {
    tag: [t.keyword, t.operatorKeyword],
    color: "#4fc1ff",
    fontWeight: "500",
  },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#e06ce0" },
  { tag: [t.typeName, t.className, t.namespace], color: "#4ee0d4" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: "#f5f58a",
  },
  { tag: [t.variableName, t.propertyName], color: "#a9d9ff" },
  {
    tag: [t.definition(t.variableName), t.definition(t.propertyName)],
    color: "#a9d9ff",
  },
  { tag: [t.string, t.special(t.string)], color: "#ff9a6e" },
  { tag: [t.number, t.integer, t.float], color: "#b5f4a5" },
  { tag: [t.bool, t.null, t.atom], color: "#4fc1ff" },
  { tag: [t.operator, t.punctuation, t.separator], color: "#e0e0e0" },
  { tag: t.tagName, color: "#4fc1ff" },
  { tag: t.attributeName, color: "#a9d9ff" },
  { tag: t.attributeValue, color: "#ff9a6e" },
  { tag: t.heading, color: "#4fc1ff", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "#4fc1ff", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: [t.meta, t.special(t.variableName)], color: "#e06ce0" },
  { tag: t.invalid, color: "#f44747" },
  { tag: t.labelName, color: "#e06ce0" },
]);

// ─── Палитра светлой темы ───
const vsCodeLightHighlight = HighlightStyle.define([
  { tag: t.comment, color: "#6a737d", fontStyle: "italic" },
  {
    tag: [t.keyword, t.operatorKeyword],
    color: "#cf222e",
    fontWeight: "500",
  },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#8250df" },
  { tag: [t.typeName, t.className, t.namespace], color: "#116329" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: "#8250df",
  },
  { tag: [t.variableName, t.propertyName], color: "#24292e" },
  {
    tag: [t.definition(t.variableName), t.definition(t.propertyName)],
    color: "#24292e",
  },
  { tag: [t.string, t.special(t.string)], color: "#0a3069" },
  { tag: [t.number, t.integer, t.float], color: "#0550ae" },
  { tag: [t.bool, t.null, t.atom], color: "#0550ae" },
  { tag: [t.operator, t.punctuation, t.separator], color: "#24292e" },
  { tag: t.tagName, color: "#116329" },
  { tag: t.attributeName, color: "#0550ae" },
  { tag: t.attributeValue, color: "#0a3069" },
  { tag: t.heading, color: "#0550ae", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "#0550ae", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: [t.meta, t.special(t.variableName)], color: "#8250df" },
  { tag: t.invalid, color: "#cf222e" },
  { tag: t.labelName, color: "#8250df" },
]);

function makeTheme(fontSize, dark = true) {
  const size = Math.max(8, Math.min(48, parseInt(fontSize, 10) || 13));
  const gut = Math.max(10, size - 1);
  const C = dark
    ? {
        bg: "#1e1e1e",
        fg: "#e0e0e0",
        gutterBg: "#252526",
        gutterFg: "#9a9a9a",
        gutterBorder: "#333",
        activeLine: "#2a2d2e",
        activeGutterBg: "#2a2d2e",
        activeGutterFg: "#d4d4d4",
        cursor: "#d4d4d4",
        selection: "#2c5a99",
        selectionMatch: "#3a3d41",
        matchingBg: "#1a4a7a",
        matchingOutline: "#4fc1ff",
        matchingFg: "#fff",
        nonmatching: "#f44747",
        panelsBg: "#1e1e1e",
        panelsFg: "#ccc",
        panelsBorder: "#333",
        inputBg: "#252526",
        inputFg: "#eee",
        inputBorder: "#444",
        btnBg: "#333",
        btnFg: "#ccc",
        btnBorder: "#444",
        btnHoverBg: "#444",
        btnHoverFg: "#fff",
        searchMatchBg: "#5a431a",
        searchMatchOutline: "#ffd966",
        searchMatchSel: "#7a5a2a",
        tooltipBg: "#252526",
        tooltipFg: "#ccc",
        tooltipBorder: "#333",
        autocompleteSelBg: "#094771",
        autocompleteSelFg: "#fff",
      }
    : {
        bg: "#ffffff",
        fg: "#1f2328",
        gutterBg: "#f6f8fa",
        gutterFg: "#6e7781",
        gutterBorder: "#d0d7de",
        activeLine: "#f3f4f6",
        activeGutterBg: "#eaeef2",
        activeGutterFg: "#1f2328",
        cursor: "#1f2328",
        selection: "#b6d7ff",
        selectionMatch: "#ffe58f",
        matchingBg: "#cce4f7",
        matchingOutline: "#0e639c",
        matchingFg: "#1f2328",
        nonmatching: "#cf222e",
        panelsBg: "#f6f8fa",
        panelsFg: "#1f2328",
        panelsBorder: "#d0d7de",
        inputBg: "#ffffff",
        inputFg: "#1f2328",
        inputBorder: "#d0d7de",
        btnBg: "#f3f4f6",
        btnFg: "#1f2328",
        btnBorder: "#d0d7de",
        btnHoverBg: "#e5e7eb",
        btnHoverFg: "#000",
        searchMatchBg: "#ffe58f",
        searchMatchOutline: "#bf8700",
        searchMatchSel: "#ffd33d",
        tooltipBg: "#ffffff",
        tooltipFg: "#1f2328",
        tooltipBorder: "#d0d7de",
        autocompleteSelBg: "#cce4f7",
        autocompleteSelFg: "#000",
      };

  return EditorView.theme(
    {
      "&": {
        height: "100%",
        fontSize: size + "px",
        backgroundColor: C.bg,
        color: C.fg,
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: '"Consolas", "Courier New", monospace',
        lineHeight: "1.45",
      },
      ".cm-content": {
        fontFamily: '"Consolas", "Courier New", monospace',
        padding: "8px 0",
        caretColor: C.cursor,
      },
      ".cm-gutters": {
        backgroundColor: C.gutterBg,
        color: C.gutterFg,
        border: "none",
        borderRight: "1px solid " + C.gutterBorder,
        fontFamily: '"Consolas", "Courier New", monospace',
        fontSize: gut + "px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: C.activeGutterBg,
        color: C.activeGutterFg,
      },
      ".cm-activeLine": {
        backgroundColor: C.activeLine,
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: C.cursor,
        borderLeftWidth: "2px",
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: C.selection,
        },
      ".cm-selectionMatch": {
        backgroundColor: C.selectionMatch,
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: C.matchingBg,
        outline: "1px solid " + C.matchingOutline,
        color: C.matchingFg,
      },
      ".cm-nonmatchingBracket": {
        color: C.nonmatching,
      },
      "&.cm-focused": { outline: "none" },

      ".cm-panels": {
        backgroundColor: C.panelsBg,
        color: C.panelsFg,
        borderTop: "1px solid " + C.panelsBorder,
        borderBottom: "1px solid " + C.panelsBorder,
        fontFamily: '"Segoe UI", sans-serif',
      },
      ".cm-panels.cm-panels-top": {
        borderBottom: "1px solid " + C.panelsBorder,
      },
      ".cm-panels input, .cm-panels textarea": {
        backgroundColor: C.inputBg,
        color: C.inputFg,
        border: "1px solid " + C.inputBorder,
        borderRadius: "3px",
        padding: "4px 8px",
        fontFamily: '"Segoe UI", sans-serif',
        fontSize: "12px",
        outline: "none",
      },
      ".cm-panels input:focus, .cm-panels textarea:focus": {
        borderColor: "#0e639c",
      },
      ".cm-panels button": {
        backgroundColor: C.btnBg,
        color: C.btnFg,
        border: "1px solid " + C.btnBorder,
        borderRadius: "3px",
        padding: "4px 10px",
        cursor: "pointer",
        fontFamily: '"Segoe UI", sans-serif',
        fontSize: "12px",
      },
      ".cm-panels button:hover": {
        backgroundColor: C.btnHoverBg,
        color: C.btnHoverFg,
      },
      ".cm-panels label": {
        color: C.panelsFg,
        fontSize: "12px",
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
      },
      ".cm-panels input[type=checkbox]": {
        accentColor: "#0e639c",
        cursor: "pointer",
      },

      ".cm-search": {
        display: "flex",
        flexWrap: "wrap",
        gap: "8px",
        alignItems: "center",
        padding: "8px 12px",
      },
      ".cm-search br": {
        display: "none",
      },
      ".cm-search .cm-textfield": {
        backgroundColor: C.inputBg,
        color: C.inputFg,
        border: "1px solid " + C.inputBorder,
        borderRadius: "4px",
        padding: "4px 8px",
        fontSize: "12px",
        fontFamily: '"Segoe UI", sans-serif',
        outline: "none",
        minWidth: "200px",
      },
      ".cm-search .cm-textfield:focus": {
        borderColor: "#0e639c",
      },
      ".cm-search .cm-button": {
        backgroundImage: "none",
        backgroundColor: C.btnBg,
        color: C.btnFg,
        border: "1px solid " + C.btnBorder,
        borderRadius: "4px",
        padding: "4px 10px",
        cursor: "pointer",
        fontSize: "12px",
        fontFamily: '"Segoe UI", sans-serif',
      },
      ".cm-search .cm-button:hover": {
        backgroundColor: C.btnHoverBg,
        color: C.btnHoverFg,
      },
      ".cm-search label": {
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        fontSize: "12px",
        color: C.panelsFg,
        cursor: "pointer",
        userSelect: "none",
      },
      ".cm-search input[type=checkbox]": {
        accentColor: "#0e639c",
        margin: 0,
        cursor: "pointer",
      },
      ".cm-search button[name=close]": {
        backgroundColor: "transparent",
        border: "none",
        color: C.panelsFg,
        fontSize: "16px",
        padding: "0 4px",
        marginLeft: "auto",
      },
      ".cm-search button[name=close]:hover": {
        color: dark ? "#fff" : "#000",
      },

      ".cm-searchMatch": {
        backgroundColor: C.searchMatchBg,
        outline: "1px solid " + C.searchMatchOutline,
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: C.searchMatchSel,
      },
      ".cm-tooltip": {
        backgroundColor: C.tooltipBg,
        color: C.tooltipFg,
        border: "1px solid " + C.tooltipBorder,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: C.autocompleteSelBg,
        color: C.autocompleteSelFg,
      },
    },
    { dark: !!dark },
  );
}

function _initialDark() {
  try {
    const ds = document.documentElement.dataset.theme;
    if (ds === "light") return false;
    if (ds === "dark") return true;
  } catch {}
  const pref = (window.ideSettings && window.ideSettings.theme) || "dark";
  if (pref === "light") return false;
  if (pref === "dark") return true;
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    return mq ? mq.matches : true;
  } catch {
    return true;
  }
}

// ─── Создание ───
function createEditor(host, opts = {}) {
  const cfg = window.ideSettings || {};
  const initialFontSize = Number(cfg.editorFontSize) || 13;
  const initialTabSize = Number(cfg.editorTabSize) || 2;
  const initialWordWrap = !!cfg.editorWordWrap;
  const initialLineNumbers = cfg.editorLineNumbers !== false;
  const initialDark = _initialDark();

  const languageCompartment = new Compartment();
  const themeCompartment = new Compartment();
  const highlightCompartment = new Compartment();
  const tabSizeCompartment = new Compartment();
  const lineWrapCompartment = new Compartment();
  const lineNumbersCompartment = new Compartment();

  const initialLang = getLanguageForPath(opts.initialPath || "");
  const bridge = {
    _programmatic: false,
    _dark: initialDark,
    _fontSize: initialFontSize,
  };

  const startState = EditorState.create({
    doc: opts.initialText || "",
    extensions: [
      lineNumbersCompartment.of(initialLineNumbers ? lineNumbers() : []),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      highlightCompartment.of(
        syntaxHighlighting(
          initialDark ? vsCodeHighlight : vsCodeLightHighlight,
          { fallback: true },
        ),
      ),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      cmPhrases,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      tabSizeCompartment.of(indentUnit.of(" ".repeat(initialTabSize))),
      lineWrapCompartment.of(initialWordWrap ? EditorView.lineWrapping : []),
      themeCompartment.of(makeTheme(initialFontSize, initialDark)),
      languageCompartment.of(initialLang),
      EditorView.updateListener.of((update) => {
        if (
          update.docChanged &&
          !bridge._programmatic &&
          typeof opts.onChange === "function"
        ) {
          opts.onChange();
        }
        if (
          update.selectionSet &&
          !bridge._programmatic &&
          typeof opts.onCursor === "function"
        ) {
          opts.onCursor();
        }
      }),
    ],
  });

  const view = new EditorView({ state: startState, parent: host });

  Object.assign(bridge, {
    view,
    languageCompartment,
    themeCompartment,
    highlightCompartment,
    tabSizeCompartment,
    lineWrapCompartment,
    lineNumbersCompartment,
    getValue: () => view.state.doc.toString(),
    setValue: (v) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: v || "" },
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setLanguage: (path) => {
      bridge._programmatic = true;
      try {
        const lang = getLanguageForPath(path || "");
        view.dispatch({ effects: languageCompartment.reconfigure(lang) });
      } finally {
        bridge._programmatic = false;
      }
    },
    setFontSize: (px) => {
      const size = Math.max(8, Math.min(48, parseInt(px, 10) || 13));
      bridge._fontSize = size;
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: themeCompartment.reconfigure(makeTheme(size, bridge._dark)),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setThemeMode: (dark) => {
      bridge._dark = !!dark;
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: [
            themeCompartment.reconfigure(
              makeTheme(bridge._fontSize, bridge._dark),
            ),
            highlightCompartment.reconfigure(
              syntaxHighlighting(
                bridge._dark ? vsCodeHighlight : vsCodeLightHighlight,
                { fallback: true },
              ),
            ),
          ],
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setTabSize: (n) => {
      const size = Math.max(1, Math.min(16, parseInt(n, 10) || 2));
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: tabSizeCompartment.reconfigure(
            indentUnit.of(" ".repeat(size)),
          ),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setWordWrap: (on) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: lineWrapCompartment.reconfigure(
            on ? EditorView.lineWrapping : [],
          ),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setLineNumbers: (on) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: lineNumbersCompartment.reconfigure(on ? lineNumbers() : []),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    getCursor: () => view.state.selection.main.head,
    setCursor: (pos) => {
      if (typeof pos !== "number" || pos < 0) return;
      bridge._programmatic = true;
      try {
        const clamped = Math.min(pos, view.state.doc.length);
        view.dispatch({ selection: { anchor: clamped, head: clamped } });
      } finally {
        bridge._programmatic = false;
      }
    },
    getSelection: () => {
      const sel = view.state.selection.main;
      return {
        text: view.state.sliceDoc(sel.from, sel.to),
        from: sel.from,
        to: sel.to,
      };
    },
    getSelectionLineRange: () => {
      const sel = view.state.selection.main;
      const startLine = view.state.doc.lineAt(sel.from).number;
      const endLine = view.state.doc.lineAt(sel.to).number;
      return { startLine, endLine };
    },
    requestMeasure: () => view.requestMeasure(),
    scrollToLine: (line) => {
      if (line < 1) return;
      const safe = Math.min(line, view.state.doc.lines);
      const info = view.state.doc.line(safe);
      bridge._programmatic = true;
      try {
        view.dispatch({
          selection: { anchor: info.from, head: info.from },
          effects: EditorView.scrollIntoView(info.from, { y: "center" }),
        });
      } finally {
        bridge._programmatic = false;
      }
      view.focus();
    },
  });

  return bridge;
}

window.cm = {
  instance: null,
  create: (host, opts) => {
    window.cm.instance = createEditor(host, opts || {});
    return window.cm.instance;
  },
};

(function waitForBoot() {
  let attempts = 0;
  const tick = () => {
    if (typeof window.onCmLoaded === "function") {
      window.onCmLoaded();
      return;
    }
    if (attempts++ >= 300) {
      console.warn("[CM6] onCmLoaded not set after 9s, giving up");
      return;
    }
    setTimeout(tick, 30);
  };
  tick();
})();

console.log(
  "[CM6] Loaded with syntax highlighting, dark/light themes, RU search panel",
);
