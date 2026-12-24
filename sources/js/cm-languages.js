// sources/js/cm-languages.js
// Определение языка CodeMirror по расширению файла.

import {
  javascript,
  html,
  css,
  json,
  python,
  java,
  cpp,
  rust,
  go,
  xml,
  markdown,
  sql,
  php,
} from "./vendor/codemirror-bundle.js";

export function getLanguageForPath(path) {
  const dot = (path || "").lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";

  if (ext && window.AICH_editor) {
    const fromPlugin = window.AICH_editor.getLanguage(ext);
    if (fromPlugin) return fromPlugin;
  }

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
    // Vue SFC / Svelte: отдельного парсера в bundle нет — template
    // доминирует, рендерим как HTML (теги/атрибуты подсвечиваются).
    case ".vue":
    case ".svelte":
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
