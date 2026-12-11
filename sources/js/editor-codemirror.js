// sources/js/editor-codemirror.js
// CodeMirror 6 с подсветкой синтаксиса. Загружается как ESM.
// Bare specifiers @codemirror/* разрешаются через <script type="importmap"> в index.html.
// Загружает ~15 языков с CDN esm.sh.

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
  defaultHighlightStyle,
  foldKeymap,
  indentUnit,
} from "@codemirror/language";
import {
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";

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

// ─── Язык по расширению ───
function getLanguageForPath(path) {
  const dot = (path || "").lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  switch (ext) {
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

// ─── Тема AICH ───
const aichTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: '"Consolas", "Courier New", monospace',
    lineHeight: "1.45",
  },
  ".cm-content": {
    fontFamily: '"Consolas", "Courier New", monospace',
    padding: "8px 0",
  },
  ".cm-gutters": {
    fontFamily: '"Consolas", "Courier New", monospace',
    fontSize: "12px",
  },
  "&.cm-focused": { outline: "none" },
});

// ─── Создание ───
function createEditor(host, opts = {}) {
  const languageCompartment = new Compartment();
  const initialLang = getLanguageForPath(opts.initialPath || "");

  // Флаг программных изменений: setValue/setCursor/setLanguage не должны
  // триггерить onChange/onCursor → иначе каждый открытый файл сразу dirty.
  const bridge = { _programmatic: false };

  const startState = EditorState.create({
    doc: opts.initialText || "",
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      indentUnit.of("  "),
      oneDark,
      aichTheme,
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

// ─── Глобальный объект (как ожидает editor.js) ───
window.cm = {
  instance: null,
  create: (host, opts) => {
    window.cm.instance = createEditor(host, opts || {});
    return window.cm.instance;
  },
};

// ─── Ждём, пока boot.js выставит window.onCmLoaded ───
// ★ Ограничиваем polling: если boot.js упал до установки onCmLoaded,
//   не крутим setTimeout вечно.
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

console.log("[CM6] Loaded with syntax highlighting for ~15 languages");
