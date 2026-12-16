// sources/js/agent-context.js
// Контекст и история агента: обрезка history, prior-context, хелперы.
// Основной цикл runAgent — в agent-run.js.

// Локальный лимит контекста для отправки в модель.
const EFFECTIVE_CONTEXT_LIMIT = 60_000;

// Сколько символов сохранять от read_file / recall_file при сжатии истории.
const TRIM_READ_FILE_HEAD = 2500;
const TRIM_RECALL_FILE_HEAD = 2500;

function trimHistoryForModel(history, maxChars = EFFECTIVE_CONTEXT_LIMIT) {
  let total = 0;
  for (const m of history) total += (m.content || "").length;
  if (total <= maxChars) return history;

  const result = [];
  const KEEP_END = 10;

  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (i === 0 || i >= history.length - KEEP_END) {
      result.push(m);
      continue;
    }
    if (m.role === "user" && typeof m.content === "string") {
      if (m.content.startsWith("РЕЗУЛЬТАТ read_file:")) {
        const head = m.content.slice(0, TRIM_READ_FILE_HEAD);
        result.push({
          ...m,
          content:
            head +
            `\n... [read_file сжато: было ${m.content.length} симв., показано ${TRIM_READ_FILE_HEAD}. Полный текст — через recall_file]`,
        });
      } else if (m.content.startsWith("РЕЗУЛЬТАТ recall_file:")) {
        const head = m.content.slice(0, TRIM_RECALL_FILE_HEAD);
        result.push({
          ...m,
          content:
            head +
            `\n... [recall_file сжато: было ${m.content.length} симв., показано ${TRIM_RECALL_FILE_HEAD}]`,
        });
      } else if (m.content.startsWith("РЕЗУЛЬТАТ ")) {
        const kind = m.content.split(":")[0];
        result.push({
          ...m,
          content: `[${kind} — ${m.content.length} симв. (сжато)]`,
        });
      } else if (m.content.startsWith("ОШИБКА ")) {
        result.push({
          ...m,
          content: m.content.slice(0, 400) + "\n... [ошибка сжата]",
        });
      } else {
        result.push(m);
      }
    } else {
      result.push(m);
    }
  }
  return result;
}

// Собирает блок памяти для первого сообщения: имена + фрагменты содержимого.
function buildPriorAgentContext() {
  if (!chatHistory.length) return "";

  const recent = chatHistory.slice(0, -1).slice(-30);
  const readSnippets = new Map();
  const filesModified = new Set();
  const recentActions = [];

  for (const msg of recent) {
    if (
      msg.kind === "agent-action" &&
      msg.status === "done" &&
      msg.toolAction
    ) {
      const t = msg.toolAction;
      if (
        (t.action === "read_file" || t.action === "recall_file") &&
        t.path &&
        msg.resultText
      ) {
        if (!readSnippets.has(t.path)) {
          const fm = msg.resultText.match(/Файл\s+[^\n]*:\n([\s\S]*)$/);
          const snippet = fm ? fm[1].slice(0, 1500) : "";
          if (snippet) readSnippets.set(t.path, snippet);
        }
      } else if (t.action === "write_file" && t.path) {
        filesModified.add(t.path);
        recentActions.push(`write_file ${t.path}`);
      } else if (t.action === "apply_patch" && t.path) {
        filesModified.add(t.path);
        recentActions.push(`apply_patch ${t.path}`);
      }
    }
  }

  const lines = [];
  if (readSnippets.size) {
    lines.push("📖 УЖЕ ПРОЧИТАНО (фрагменты содержимого):");
    let count = 0;
    for (const [p, snippet] of readSnippets) {
      if (count++ >= 5) {
        lines.push(`  … и ещё ${readSnippets.size - 5} файлов (recall_file)`);
        break;
      }
      lines.push(`  ### ${p}`);
      lines.push(
        snippet
          .split("\n")
          .map((l) => "    " + l)
          .join("\n"),
      );
      lines.push("");
    }
  }
  if (filesModified.size) {
    const arr = [...filesModified];
    const shown = arr.slice(0, 15).join(", ");
    const more = arr.length > 15 ? ` … и ещё ${arr.length - 15}` : "";
    lines.push(`✏️ УЖЕ ИЗМЕНЕНО: ${shown}${more}`);
  }
  if (recentActions.length) {
    const shown = recentActions.slice(-5).join("; ");
    lines.push(`🛠 Последние действия: ${shown}`);
  }

  if (!lines.length) return "";

  return (
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n" +
    "📋 КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ В ЭТОЙ СЕССИИ:\n" +
    lines.join("\n") +
    "\n\n⚠️ ФАЙЛЫ ИЗ СПИСКА УЖЕ ПРОЧИТАНЫ (см. фрагменты выше). " +
    "Для полного текста используй recall_file. " +
    "НЕ ПЕРЕЧИТЫВАЙ их через read_file — переходи к apply_patch/write_file/recall_file.\n" +
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n"
  );
}

// Краткое человекочитаемое описание последнего действия агента.
// Используется в resume-сообщении, чтобы модель не гадала, что делать.
function describeLastAction(a) {
  if (!a || typeof a !== "object") return "(нет данных)";
  const act = String(a.action || "?");
  if (act === "done")
    return `done — "${String(a.message || "").slice(0, 120)}"`;
  if (act === "apply_patch" || act === "write_file")
    return `${act} ${a.path || "?"}`;
  if (act === "read_file" || act === "recall_file")
    return `${act} ${a.path || "?"}${a.offset ? ` (offset=${a.offset})` : ""}`;
  if (act === "grep")
    return `grep /${String(a.pattern || "").slice(0, 60)}/ в ${a.path || "."}`;
  if (act === "run_shell")
    return `run_shell: ${String(a.command || "").slice(0, 100)}`;
  if (act === "list_dir") return `list_dir ${a.path || "."}`;
  if (act === "verify_syntax") return `verify_syntax ${a.path || "?"}`;
  if (act === "selftest") return `selftest ${a.only || "все"}`;
  return `${act} ${a.path || ""}`.trim();
}

// Короткий хеш строки (base36). Нужен для ключей зацикливания —
// чтобы разные патчи/контент не схлопывались в один ключ.
function _shortHash(s) {
  const str = String(s || "");
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

function _hashPatches(patches) {
  if (!Array.isArray(patches)) return "0";
  const str = patches
    .map((p) => String(p?.search || "") + "|" + String(p?.replace || ""))
    .join("\n");
  return _shortHash(str);
}
