// sources/server/agent.js
// Агент: парсинг JSON-ответа модели, валидация формы, один шаг.
// Выполнение tool-действий — в agent-tools.js (реэкспортируется ниже).

import { AGENT_HISTORY_KEEP, AGENT_SYSTEM_PROMPT } from "./config.js";
import { callAIChat } from "./ai.js";

// Реэкспорт для IPC-роутера (ipc.js импортирует agentExecute из agent.js).
export { agentExecute } from "./agent-tools.js";

// ─── Парсинг JSON-ответа модели ───

function extractBalancedJsonObjects(text) {
  const results = [];
  let depth = 0,
    start = -1,
    inString = false,
    escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) depth--;
      if (depth === 0 && start >= 0) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return results;
}

export function extractAction(text) {
  if (!text) return { action: "done", message: "Пустой ответ модели." };

  const tryParse = (s) => {
    try {
      let fixed = s.trim();
      if (!fixed) return null;
      return JSON.parse(fixed);
    } catch {
      try {
        let fixed = s.trim();
        const start = fixed.indexOf("{");
        const end = fixed.lastIndexOf("}");
        if (start >= 0 && end > start) {
          fixed = fixed.slice(start, end + 1);
          fixed = fixed.replace(/,\s*([}\]])/g, "$1");
          return JSON.parse(fixed);
        }
      } catch {}
      return null;
    }
  };

  let obj = tryParse(text);
  if (obj && typeof obj === "string") {
    const inner = tryParse(obj);
    if (inner && inner.action) return inner;
  }
  if (obj && obj.action) return obj;

  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) {
    obj = tryParse(m[1]);
    if (obj && typeof obj === "string") {
      const inner = tryParse(obj);
      if (inner && inner.action) return inner;
    }
    if (obj && obj.action) return obj;
  }

  const objects = extractBalancedJsonObjects(text);
  for (const candidate of objects) {
    obj = tryParse(candidate);
    if (obj && obj.action) return obj;
  }

  const doneMatch = text.match(
    /\{\s*"action"\s*:\s*"done"\s*,\s*"message"\s*:\s*"([\s\S]*)"\s*\}/,
  );
  if (doneMatch) {
    let msg = doneMatch[1];
    msg = msg.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return { action: "done", message: msg };
  }

  console.warn("extractAction fallback, текст:", text.slice(0, 200));
  throw new Error(
    "Модель вернула текст вместо JSON-действия. Ответ модели: " +
      text.trim().slice(0, 300),
  );
}

export function validateActionShape(action) {
  if (!action || typeof action !== "object") {
    throw new Error("Действие не является объектом.");
  }
  if (typeof action.action !== "string" || !action.action.trim()) {
    throw new Error("Поле action обязательно и должно быть непустой строкой.");
  }
  const pathRequired = [
    "read_file",
    "recall_file",
    "list_dir",
    "grep",
    "apply_patch",
    "write_file",
    "verify_syntax",
  ];
  if (pathRequired.includes(action.action)) {
    if (typeof action.path !== "string" || !action.path.trim()) {
      throw new Error(
        `Для действия "${action.action}" поле path обязательно и должно быть непустой строкой.`,
      );
    }
  }
  if (action.action === "apply_patch") {
    if (!Array.isArray(action.patches) || !action.patches.length) {
      throw new Error(
        'apply_patch: поле patches обязательно и должно быть непустым массивом [{"search":"...","replace":"..."}].',
      );
    }
    for (let i = 0; i < action.patches.length; i++) {
      const p = action.patches[i] || {};
      if (typeof p.search !== "string" || !p.search.trim()) {
        throw new Error(
          `apply_patch: у патча #${i + 1} поле search обязательно и должно быть непустой строкой.`,
        );
      }
      if (typeof p.replace !== "string") {
        throw new Error(
          `apply_patch: у патча #${i + 1} поле replace обязательно (для удаления — пустая строка "").`,
        );
      }
    }
  }
  if (action.action === "write_file") {
    if (typeof action.content !== "string") {
      throw new Error(
        'write_file: поле content обязательно и должно быть строкой (для пустого файла — "").',
      );
    }
  }
  if (action.action === "run_shell") {
    if (typeof action.command !== "string" || !action.command.trim()) {
      throw new Error(
        "run_shell: поле command обязательно и должно быть непустой строкой.",
      );
    }
    if (action.command.length > 2000) {
      throw new Error(
        `run_shell: command слишком длинная (${action.command.length} симв., максимум 2000).`,
      );
    }
  }
  if (action.action === "done") {
    if (typeof action.message !== "string") {
      throw new Error("done: поле message обязательно и должно быть строкой.");
    }
  }
  if (action.offset != null && !Number.isFinite(Number(action.offset))) {
    throw new Error("Поле offset должно быть числом.");
  }
  if (action.limit != null && !Number.isFinite(Number(action.limit))) {
    throw new Error("Поле limit должно быть числом.");
  }
  if (action.offset != null) action.offset = Number(action.offset);
  if (action.limit != null) action.limit = Number(action.limit);
  if (typeof action.path === "string") action.path = action.path.trim();
  return action;
}

export async function agentStep(
  root,
  history,
  preferredProvider = null,
  signal = null,
  options = {},
) {
  const task = options.task || "";

  let trimmed;
  if (history.length <= AGENT_HISTORY_KEEP) {
    trimmed = history;
  } else {
    trimmed = [history[0], ...history.slice(-(AGENT_HISTORY_KEEP - 1))];
  }

  const messages = [
    { role: "system", content: AGENT_SYSTEM_PROMPT },
    ...trimmed,
  ];

  if (task) {
    messages.push({
      role: "user",
      content: `🚨 КРИТИЧЕСКОЕ НАПОМИНАНИЕ: Твоя задача — "${task}". Смотри в блок "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" в самом первом сообщении. Если файл там есть — НЕ ПЕРЕЧИТЫВАЙ его через read_file, используй recall_file. ВЫПОЛНЯЙ задачу: используй apply_patch или write_file.`,
    });
  }

  const r = await callAIChat(messages, signal, preferredProvider, options);

  if (!r || !r.content || !r.content.trim()) {
    throw new Error("Модель вернула пустой ответ.");
  }

  let action;
  try {
    action = extractAction(r.content);
    validateActionShape(action);
  } catch (e) {
    throw new Error(
      `Некорректный ответ модели: ${e.message}\n\nВерни РОВНО ОДИН JSON-объект по схеме действия.`,
    );
  }

  return {
    action,
    raw: r.content,
    reasoning: r.reasoning || "",
    provider: r.provider || "",
    providerName: r.providerName || "",
    model: r.model || "",
  };
}
