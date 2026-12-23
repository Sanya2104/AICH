// sources/js/cm-theme.js
// Темы CodeMirror (VS Code Dark+ и светлая) + функция makeTheme.

import { EditorView, HighlightStyle } from "./vendor/codemirror-bundle.js";
import { tags as t } from "./vendor/codemirror-bundle.js";

export const vsCodeHighlight = HighlightStyle.define([
  { tag: t.comment, color: "#7ea86c", fontStyle: "italic" },
  { tag: [t.keyword, t.operatorKeyword], color: "#4fc1ff", fontWeight: "500" },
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

export const vsCodeLightHighlight = HighlightStyle.define([
  { tag: t.comment, color: "#6a737d", fontStyle: "italic" },
  { tag: [t.keyword, t.operatorKeyword], color: "#cf222e", fontWeight: "500" },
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

// Чтение CSS-переменной из :root (единый источник правды — tokens.css).
// Возвращает fallback, если переменная не задана (например, до загрузки CSS).
function _cssVar(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}

// Палитра CodeMirror собирается ИЗ токенов интерфейса, поэтому редактор
// всегда в одном тоне с панелями/чатом (единая шкала поверхностей).
// Fallback-значения — тёмная/светлая темы tokens.css на момент v3.
function _cmPalette(dark) {
  const D = dark;
  return {
    bg: _cssVar("--bg-code", D ? "#2e2e2e" : "rgba(246,248,250,0.9)"),
    fg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    gutterBg: "transparent",
    gutterFg: _cssVar("--text-faint", D ? "#6e6e6e" : "#8b95a3"),
    gutterBorder: _cssVar("--border", D ? "rgba(255,255,255,0.08)" : "rgba(23,30,42,0.09)"),
    activeLine: _cssVar("--bg-raised", D ? "rgba(255,255,255,0.06)" : "rgba(23,30,42,0.05)"),
    activeGutterBg: _cssVar("--bg-raised", D ? "rgba(255,255,255,0.06)" : "rgba(23,30,42,0.05)"),
    activeGutterFg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    cursor: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    selection: D ? "rgba(91,157,255,0.45)" : "rgba(37,99,235,0.30)",
    selectionMatch: _cssVar("--bg-hover", D ? "rgba(255,255,255,0.12)" : "rgba(23,30,42,0.09)"),
    matchingBg: D ? "rgba(91,157,255,0.35)" : "rgba(37,99,235,0.20)",
    matchingOutline: _cssVar("--accent", D ? "#5b9dff" : "#2563eb"),
    matchingFg: _cssVar("--text-strong", D ? "#f0f0f0" : "#171b22"),
    nonmatching: _cssVar("--accent-red", D ? "#ef5350" : "#dc2626"),
    panelsBg: _cssVar("--bg-sidebar", D ? "rgba(54,54,54,0.92)" : "rgba(255,255,255,0.8)"),
    panelsFg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    panelsBorder: _cssVar("--glass-border", D ? "rgba(255,255,255,0.11)" : "rgba(23,30,42,0.1)"),
    inputBg: _cssVar("--bg-input", D ? "rgba(42,42,42,0.7)" : "rgba(255,255,255,0.85)"),
    inputFg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    inputBorder: _cssVar("--border", D ? "rgba(255,255,255,0.08)" : "rgba(23,30,42,0.09)"),
    btnBg: _cssVar("--bg-raised", D ? "rgba(255,255,255,0.06)" : "rgba(23,30,42,0.05)"),
    btnFg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    btnBorder: _cssVar("--border", D ? "rgba(255,255,255,0.08)" : "rgba(23,30,42,0.09)"),
    btnHoverBg: _cssVar("--bg-hover", D ? "rgba(255,255,255,0.1)" : "rgba(23,30,42,0.075)"),
    btnHoverFg: _cssVar("--text-strong", D ? "#f0f0f0" : "#171b22"),
    searchMatchBg: D ? "rgba(255,202,40,0.3)" : "rgba(202,138,4,0.25)",
    searchMatchOutline: _cssVar("--accent-yellow", D ? "#ffca28" : "#ca8a04"),
    searchMatchSel: D ? "rgba(255,202,40,0.5)" : "rgba(202,138,4,0.4)",
    tooltipBg: _cssVar("--bg-sidebar", D ? "rgba(54,54,54,0.92)" : "rgba(255,255,255,0.8)"),
    tooltipFg: _cssVar("--text-main", D ? "#d6d6d6" : "#2c3340"),
    tooltipBorder: _cssVar("--glass-border", D ? "rgba(255,255,255,0.11)" : "rgba(23,30,42,0.1)"),
    autocompleteSelBg: _cssVar("--accent-soft-2", D ? "rgba(77,182,172,0.24)" : "rgba(37,99,235,0.16)"),
    autocompleteSelFg: _cssVar("--text-strong", D ? "#f0f0f0" : "#171b22"),
  };
}

export function makeTheme(fontSize, dark = true) {
  const size = Math.max(8, Math.min(48, parseInt(fontSize, 10) || 13));
  const gut = Math.max(10, size - 1);
  const C = _cmPalette(dark);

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
      ".cm-activeLine": { backgroundColor: C.activeLine },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: C.cursor,
        borderLeftWidth: "2px",
      },
      /* Единый принцип выделения: drawSelection() ОТКЛЮЧЁН (конфликтовал
         с нативным ::selection — двойной рендер, «мерца» цвет). Теперь
         единственный источник — нативное ::selection браузера, единый
         стабильный цвет для всех состояний (фокус/без фокуса/клик). */
      ".cm-content ::selection": { backgroundColor: C.selection },
      ".cm-content *::selection": { backgroundColor: C.selection },
      ".cm-line ::selection": { backgroundColor: C.selection },
      ".cm-selectionMatch": { backgroundColor: C.selectionMatch },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: C.matchingBg,
        outline: "1px solid " + C.matchingOutline,
        color: C.matchingFg,
      },
      ".cm-nonmatchingBracket": { color: C.nonmatching },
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
        borderColor: dark ? "#60a5fa" : "#2563eb",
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
        accentColor: dark ? "#60a5fa" : "#2563eb",
        cursor: "pointer",
      },
      ".cm-search": {
        display: "flex",
        flexWrap: "wrap",
        gap: "8px",
        alignItems: "center",
        padding: "8px 12px",
      },
      ".cm-search br": { display: "none" },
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
        borderColor: dark ? "#60a5fa" : "#2563eb",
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
        accentColor: dark ? "#60a5fa" : "#2563eb",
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
      ".cm-search button[name=close]:hover": { color: dark ? "#fff" : "#000" },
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
