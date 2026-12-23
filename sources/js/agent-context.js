// sources/js/agent-context.js
// Контекст и история агента: prior-context, describeLastAction.
// trimHistory, shortHash, hashPatches перенесены в Utils (utils.js).
// Основной цикл runAgent — в agent-run.js.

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
    lines.push(`<i class="ti ti-tool"></i> Последние действия: ${shown}`);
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
