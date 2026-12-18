// sources/server/agent.js
// Агент: парсинг JSON-ответа модели, валидация формы, один шаг.
// Выполнение tool-действий — в agent-tools.js (реэкспортируется ниже).

import {
  AGENT_HISTORY_KEEP,
  AGENT_SYSTEM_PROMPT,
  AGENT_CHAT_SYSTEM_PROMPT,
  MAX_WRITE_FILE_CHARS,
} from "./config.js";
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
    "edit_lines",
    "write_file",
    "revert_file",
    "verify_syntax",
  ];
  if (pathRequired.includes(action.action)) {
    if (typeof action.path !== "string" || !action.path.trim()) {
      throw new Error(
        `Для действия "${action.action}" поле path обязательно и должно быть непустой строкой.`,
      );
    }
  }
  // find_files: pattern опционален (дефолт "*" — все файлы в path).
  // Если передан — должен быть строкой (пустая строка = "*").
  if (action.action === "find_files") {
    if (action.pattern != null && typeof action.pattern !== "string") {
      throw new Error("find_files: поле pattern должно быть строкой.");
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
  if (action.action === "edit_lines") {
    const startLine = Number(action.startLine);
    const endLine = Number(action.endLine);
    if (!Number.isFinite(startLine) || startLine < 1) {
      throw new Error("edit_lines: startLine должно быть числом ≥ 1.");
    }
    if (!Number.isFinite(endLine) || endLine < startLine) {
      throw new Error("edit_lines: endLine должно быть числом ≥ startLine.");
    }
    if (typeof action.newContent !== "string") {
      throw new Error(
        'edit_lines: поле newContent обязательно и должно быть строкой (для удаления строк — "").',
      );
    }
    action.startLine = startLine;
    action.endLine = endLine;
  }
  if (action.action === "write_file") {
    if (typeof action.content !== "string") {
      throw new Error(
        'write_file: поле content обязательно и должно быть строкой (для пустого файла — "").',
      );
    }
    if (action.content.length > MAX_WRITE_FILE_CHARS) {
      throw new Error(
        `write_file: content слишком большой (${action.content.length} симв., максимум ${MAX_WRITE_FILE_CHARS}). Используй apply_patch или edit_lines для точечных правок.`,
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

// Нормализация taskKind: 4 режима + backward-compat для старого API
// ("question" → "ask", "modify" → "agent").
function _normalizeTaskKind(raw) {
  const k = String(raw || "").trim();
  if (k === "question") return "ask";
  if (k === "modify") return "agent";
  if (k === "chat" || k === "ask" || k === "plan" || k === "agent") return k;
  return "agent";
}

export async function agentStep(
  root,
  history,
  preferredProvider = null,
  signal = null,
  options = {},
) {
  const task = options.task || "";
  const taskKind = _normalizeTaskKind(options.taskKind);
  const isChatMode = taskKind === "chat";

  let trimmed;
  if (history.length <= AGENT_HISTORY_KEEP) {
    trimmed = history;
  } else {
    trimmed = [history[0], ...history.slice(-(AGENT_HISTORY_KEEP - 1))];
  }

  // В CHAT-режиме — короткий system prompt (~800 симв.),
  // в остальных — полный AGENT_SYSTEM_PROMPT (~5 КБ).
  const systemPrompt = isChatMode
    ? AGENT_CHAT_SYSTEM_PROMPT
    : AGENT_SYSTEM_PROMPT;

  const messages = [{ role: "system", content: systemPrompt }, ...trimmed];

  // Подсказка-задача для модели (зависит от режима).
  // Для chat — не добавляем (короткий system prompt уже содержит всё).
  if (task) {
    if (taskKind === "ask") {
      messages.push({
        role: "user",
        content:
          `Вопрос о проекте/коде: "${task}"\n\n` +
          `• Читай нужные файлы (read_file / grep / list_dir / find_files), но НЕ используй apply_patch / write_file / edit_lines / revert_file.\n` +
          `• Если файл уже в "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" — recall_file вместо read_file.\n` +
          `• Ищешь ФАЙЛ по имени → find_files (а не grep).\n` +
          `• Заверши через done с готовым ответом.`,
      });
    } else if (taskKind === "plan") {
      messages.push({
        role: "user",
        content:
          `Задача: спланируй решение для "${task}".\n\n` +
          `• Изучи код (read_file / grep / list_dir / find_files), НЕ меняй файлы.\n` +
          `• Верни план: что менять, в каких файлах, почему.\n` +
          `• Заверши через done.`,
      });
    } else if (taskKind === "agent") {
      messages.push({
        role: "user",
        content:
          `Задача — ИЗМЕНЕНИЕ КОДА: "${task}"\n\n` +
          `• Используй apply_patch / edit_lines / write_file для правок.\n` +
          `• Если файл уже в "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" — recall_file вместо read_file.\n` +
          `• Если apply_patch не получается — edit_lines по номерам строк или write_file.\n` +
          `• Если ты понял, что задача на самом деле — просто вопрос, верни done с ответом.`,
      });
    }
    // chat: система уже содержит все инструкции.
  }

  // operation: "agent-step" → temperature 0 и отключение «хвоста»
  // при finish_reason=length (см. ai.js → ZERO_TEMP_OPERATIONS).
  const r = await callAIChat(messages, signal, preferredProvider, {
    ...options,
    operation: "agent-step",
  });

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
