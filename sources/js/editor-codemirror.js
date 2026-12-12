// sources/js/editor-codemirror.js
// CodeMirror 6 с подсветкой синтаксиса. Загружается как ESM.
// Bare specifiers @codemirror/* разрешаются через <script type="importmap"> в index.html.
// Загружает ~15 языков с CDN esm.sh + smali через StreamLanguage.
// Тема — VS Code Dark+ с усиленной насыщенностью (в тон каркасу IDE AICH).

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
// ★ Используем тот же список инструкций, что зарегистрирован в core.js
//   для hljs-smali — единый источник правды.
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

    // Комментарий — до конца строки
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }

    // Строка "..." с поддержкой escape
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

    // Директива в начале строки (.class, .super, .method, ...)
    if (stream.peek() === ".") {
      const before = stream.string.slice(0, stream.pos);
      if (/^\s*$/.test(before)) {
        stream.next();
        stream.match(/^[a-zA-Z][a-zA-Z0-9_]*/);
        return "keyword";
      }
    }

    // Тип Lpackage/Name;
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

    // Метка :name
    if (stream.peek() === ":") {
      stream.next();
      stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
      return "labelName";
    }

    // Регистр vN / pN
    if (stream.match(/^[vp]\d+/)) return "variableName";

    // Числа: hex, float, decimal
    if (stream.match(/^-?0x[0-9a-fA-F]+[LlSsTt]?/)) return "number";
    if (stream.match(/^-?\d+\.\d+([eE][+-]?\d+)?[fFdD]?/)) return "number";
    if (stream.match(/^-?\d+[LlSsTt]?/)) return "number";

    // Инструкции и прочие идентификаторы
    if (/[a-zA-Z_]/.test(stream.peek() || "")) {
      const word = stream.match(/^[a-zA-Z_][-a-zA-Z0-9_/]*/);
      if (word && SMALI_INSTR.has(word[0])) return "keyword";
      return null;
    }

    stream.next();
    return null;
  },
});

// ─── Язык по расширению ───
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

// ─── Палитра VS Code Dark+ с усиленной яркостью ───
// ★ База — оригинальные цвета dark_plus.json, но насыщенность поднята
//   на ~20–30%, чтобы на тёмном IDE-фоне (#1e1e1e) не выглядело блекло.
//   Оттенки сохранены, узнаваемость VS Code не потеряна.
const vsCodeHighlight = HighlightStyle.define([
  // комментарии — чуть ярче и зелёнее
  { tag: t.comment, color: "#7ea86c", fontStyle: "italic" },
  // ключевые слова (keyword/операторы-слова)
  {
    tag: [t.keyword, t.operatorKeyword],
    color: "#4fc1ff",
    fontWeight: "500",
  },
  // управляющие конструкции (if/for/return) — ярче розовый
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#e06ce0" },
  // типы/классы/неймспейсы — насыщенный бирюзовый
  { tag: [t.typeName, t.className, t.namespace], color: "#4ee0d4" },
  // функции/методы — насыщенный жёлтый
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: "#f5f58a",
  },
  // переменные/свойства — заметно ярче голубой
  { tag: [t.variableName, t.propertyName], color: "#a9d9ff" },
  {
    tag: [t.definition(t.variableName), t.definition(t.propertyName)],
    color: "#a9d9ff",
  },
  // строки — насыщенный оранжевый
  { tag: [t.string, t.special(t.string)], color: "#ff9a6e" },
  // числа — насыщенный лаймово-зелёный
  { tag: [t.number, t.integer, t.float], color: "#b5f4a5" },
  // bool/null/atom
  { tag: [t.bool, t.null, t.atom], color: "#4fc1ff" },
  // операторы/пунктуация — светлее базового
  { tag: [t.operator, t.punctuation, t.separator], color: "#e0e0e0" },
  // HTML/XML
  { tag: t.tagName, color: "#4fc1ff" },
  { tag: t.attributeName, color: "#a9d9ff" },
  { tag: t.attributeValue, color: "#ff9a6e" },
  // Markdown
  { tag: t.heading, color: "#4fc1ff", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "#4fc1ff", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  // meta / special
  { tag: [t.meta, t.special(t.variableName)], color: "#e06ce0" },
  // ошибки/невалидное — оставляем резкий красный
  { tag: t.invalid, color: "#f44747" },
  // ★ Smali: метки (StreamLanguage отдаёт labelName) — ярче розовый.
  { tag: t.labelName, color: "#e06ce0" },
]);

const vsCodeTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "13px",
      backgroundColor: "#1e1e1e",
      color: "#e0e0e0",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: '"Consolas", "Courier New", monospace',
      lineHeight: "1.45",
    },
    ".cm-content": {
      fontFamily: '"Consolas", "Courier New", monospace',
      padding: "8px 0",
      caretColor: "#d4d4d4",
    },
    ".cm-gutters": {
      backgroundColor: "#252526",
      color: "#9a9a9a",
      border: "none",
      borderRight: "1px solid #333",
      fontFamily: '"Consolas", "Courier New", monospace',
      fontSize: "12px",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#2a2d2e",
      color: "#d4d4d4",
    },
    ".cm-activeLine": {
      backgroundColor: "#2a2d2e",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#d4d4d4",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "#2c5a99",
      },
    ".cm-selectionMatch": {
      backgroundColor: "#3a3d41",
    },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
      backgroundColor: "#1a4a7a",
      outline: "1px solid #4fc1ff",
      color: "#fff",
    },
    ".cm-nonmatchingBracket": {
      color: "#f44747",
    },
    "&.cm-focused": { outline: "none" },

    // ★ Панель поиска (Ctrl+F) — под стиль IDE.
    ".cm-panels": {
      backgroundColor: "#1e1e1e",
      color: "#ccc",
      borderTop: "1px solid #333",
      borderBottom: "1px solid #333",
      fontFamily: '"Segoe UI", sans-serif',
    },
    ".cm-panels.cm-panels-top": {
      borderBottom: "1px solid #333",
    },
    ".cm-panels input, .cm-panels textarea": {
      backgroundColor: "#252526",
      color: "#eee",
      border: "1px solid #444",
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
      backgroundColor: "#333",
      color: "#ccc",
      border: "1px solid #444",
      borderRadius: "3px",
      padding: "4px 10px",
      cursor: "pointer",
      fontFamily: '"Segoe UI", sans-serif',
      fontSize: "12px",
    },
    ".cm-panels button:hover": {
      backgroundColor: "#444",
      color: "#fff",
    },
    ".cm-panels label": {
      color: "#ccc",
      fontSize: "12px",
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
    },
    ".cm-panels input[type=checkbox]": {
      accentColor: "#0e639c",
      cursor: "pointer",
    },

    // ★ Панель поиска: гибкий layout в одну/две строки.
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
      backgroundColor: "#1e1e1e",
      color: "#eee",
      border: "1px solid #444",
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
      backgroundColor: "#333",
      color: "#ccc",
      border: "1px solid #444",
      borderRadius: "4px",
      padding: "4px 10px",
      cursor: "pointer",
      fontSize: "12px",
      fontFamily: '"Segoe UI", sans-serif',
    },
    ".cm-search .cm-button:hover": {
      backgroundColor: "#444",
      color: "#fff",
    },
    ".cm-search label": {
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
      fontSize: "12px",
      color: "#aaa",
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
      color: "#888",
      fontSize: "16px",
      padding: "0 4px",
      marginLeft: "auto",
    },
    ".cm-search button[name=close]:hover": {
      color: "#fff",
    },

    ".cm-searchMatch": {
      backgroundColor: "#5a431a",
      outline: "1px solid #ffd966",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "#7a5a2a",
    },
    ".cm-tooltip": {
      backgroundColor: "#252526",
      color: "#ccc",
      border: "1px solid #333",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "#094771",
      color: "#fff",
    },
  },
  { dark: true },
);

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
      // ★ Тема: VS Code Dark+ с усиленной насыщенностью + semantic-токены.
      syntaxHighlighting(vsCodeHighlight, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      // ★ Локализация панели поиска.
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
      indentUnit.of("  "),
      vsCodeTheme,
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

console.log(
  "[CM6] Loaded with syntax highlighting for ~15 languages + smali, VS Code Dark+ (bright) theme, RU search panel",
);
