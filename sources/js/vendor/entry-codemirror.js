// sources/js/vendor/entry-codemirror.js
// Точка входа для сборки codemirror-bundle.js (esbuild).
// ВАЖНО: НЕ импортировать сюда ничего лишнего — список должен покрывать
// все named-импорты из cm-languages.js / cm-theme.js / editor-codemirror.js.
// esbuild дедуплицирует общие зависимости (@lezer/lr, @lezer/common и т.д.),
// поэтому в бандле РОВНО ОДИН экземпляр каждого модуля (без этого markdown
// ломает подсветку всех вкладок: Buffer-узды одного экземпляра lezer не
// проходят instanceof-проверку другого → краш highlight-плагина).

export { EditorState, Compartment } from "@codemirror/state";
export { RangeSetBuilder } from "@codemirror/state";
export {
  EditorView,
  keymap,
  lineNumbers,
  gutter,
  GutterMarker,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
} from "@codemirror/view";
export {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
export { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
export {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
export {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  HighlightStyle,
  StreamLanguage,
} from "@codemirror/language";
export { javascript } from "@codemirror/lang-javascript";
export { html } from "@codemirror/lang-html";
export { css } from "@codemirror/lang-css";
export { json } from "@codemirror/lang-json";
export { python } from "@codemirror/lang-python";
export { java } from "@codemirror/lang-java";
export { cpp } from "@codemirror/lang-cpp";
export { rust } from "@codemirror/lang-rust";
export { go } from "@codemirror/lang-go";
export { xml } from "@codemirror/lang-xml";
export { markdown } from "@codemirror/lang-markdown";
export { sql } from "@codemirror/lang-sql";
export { php } from "@codemirror/lang-php";
export { tags } from "@lezer/highlight";