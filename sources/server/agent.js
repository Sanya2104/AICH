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
export {
  agentExecute,
  agentMarkTurnStart,
  agentRevertTurn,
} from "./agent-tools.js";

// ─── Нативный tool-calling: схемы инструментов ───
// OpenAI-совместимые function-схемы. Используются, когда провайдер
// объявляет capabilities.tools === "native" (см. ai-compat.js / ai.js).
// Аргументы зеркалят JSON-форму действия (validateActionShape).

function _toolSchema(name, description, properties, required = []) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
      },
    },
  };
}

const _strProp = (description) => ({ type: "string", description });

export const AGENT_TOOL_SCHEMAS = [
  _toolSchema(
    "read_file",
    "Прочитать файл проекта. ≤12000 символов — целиком; больше — по частям (offset/limit).",
    {
      path: _strProp("Путь файла относительно корня проекта"),
      offset: { type: "number", description: "Смещение в символах (кратно 12000)" },
      limit: { type: "number", description: "Максимум символов за чтение" },
    },
    ["path"],
  ),
  _toolSchema(
    "recall_file",
    "Вернуть уже прочитанный в этой сессии файл из кэша (дешевле read_file).",
    {
      path: _strProp("Путь файла"),
      offset: { type: "number", description: "Смещение в символах" },
      limit: { type: "number", description: "Максимум символов" },
    },
    ["path"],
  ),
  _toolSchema(
    "list_dir",
    "Содержимое папки проекта (один уровень).",
    { path: _strProp("Путь папки относительно корня проекта") },
    ["path"],
  ),
  _toolSchema(
    "find_files",
    "Поиск файлов ПО ИМЕНИ (glob-подстрока, например *test*). Не по содержимому.",
    {
      pattern: _strProp("Glob-шаблон имени; по умолчанию * (все файлы)"),
      path: _strProp("Папка поиска (по умолчанию корень)"),
      maxResults: { type: "number", description: "Лимит результатов (≤200)" },
    },
  ),
  _toolSchema(
    "grep",
    "Поиск по СОДЕРЖИМОМУ файлов регулярным выражением (по умолчанию без учёта регистра).",
    {
      pattern: _strProp("Регулярное выражение"),
      path: _strProp("Папка/файл поиска"),
      context: { type: "number", description: "Контекст: 1 → ±1 строка" },
      caseSensitive: { type: "boolean", description: "Учитывать регистр" },
    },
    ["pattern", "path"],
  ),
  _toolSchema(
    "apply_patch",
    "Точечная правка файла: массив пар search/replace. search КОПИРУЙ из read_file (≥2 строк или ≥30 символов).",
    {
      path: _strProp("Путь файла"),
      patches: {
        type: "array",
        description: 'Патчи [{"search":"...","replace":"..."}]',
        items: {
          type: "object",
          properties: {
            search: _strProp("Фрагмент для замены (копия из файла)"),
            replace: _strProp("Новый фрагмент (пустая строка = удаление)"),
          },
          required: ["search", "replace"],
        },
      },
    },
    ["path", "patches"],
  ),
  _toolSchema(
    "edit_lines",
    "Замена строк файла по номерам (1-based, включительно). newContent=\"\" — удалить строки.",
    {
      path: _strProp("Путь файла"),
      startLine: { type: "number", description: "Перемая строка (≥1)" },
      endLine: { type: "number", description: "Последняя строка (≥ startLine)" },
      newContent: _strProp("Новое содержимое диапазона"),
    },
    ["path", "startLine", "endLine", "newContent"],
  ),
  _toolSchema(
    "write_file",
    "Создать файл или перезаписать его целиком (лимит 50000 символов).",
    {
      path: _strProp("Путь файла"),
      content: _strProp("Полное содержимое файла"),
    },
    ["path", "content"],
  ),
  _toolSchema(
    "revert_file",
    "Откатить файл к снапшоту (состояние до последней правки агента в сессии).",
    { path: _strProp("Путь файла") },
    ["path"],
  ),
  _toolSchema(
    "verify_syntax",
    "Проверить синтаксис файла (JS/JSON/HTML/CSS) после правки.",
    { path: _strProp("Путь файла") },
    ["path"],
  ),
  _toolSchema(
    "run_shell",
    "Выполнить shell-команду (Windows cmd, таймаут 120с). Destructive-команды блокируются.",
    { command: _strProp("Команда для выполнения") },
    ["command"],
  ),
  _toolSchema(
    "selftest",
    "Запустить самопроверку AICH (только при само-правках AICH).",
    { only: _strProp("Только указанная проверка") },
  ),
  _toolSchema(
    "plan",
    "Вернуть план задачи (режим PLAN): список шагов. НЕ выполняй действия — пользователь подтвердит план.",
    {
      steps: {
        type: "array",
        description: "Список шагов плана",
        items: { type: "string" },
      },
    },
    ["steps"],
  ),
  _toolSchema(
    "done",
    "Завершить задачу с готовым ответом/отчётом.",
    { message: _strProp("Готовый ответ или отчёт о проделанной работе") },
    ["message"],
  ),
];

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

// Однопроходный unescape JSON-строки (правильный порядок: каждый escape
// обрабатывается один раз слева направо). Последовательные replace'ы
// ломали бы `\\n` (литеральный backslash+n): сначала \\→\ превратило бы
// его в \n, а затем \n→newline — и литерал стал бы переводом строки.
function unescapeJsonString(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === "n") {
        out += "\n";
        i++;
        continue;
      }
      if (next === "r") {
        out += "\r";
        i++;
        continue;
      }
      if (next === "t") {
        out += "\t";
        i++;
        continue;
      }
      if (next === '"') {
        out += '"';
        i++;
        continue;
      }
      if (next === "\\") {
        out += "\\";
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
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

  // Нежадный захват: жадный ([\s\S]*) съедал всё до последней "}" в тексте.
  const doneMatch = text.match(
    /\{\s*"action"\s*:\s*"done"\s*,\s*"message"\s*:\s*"([\s\S]*?)"\s*\}/,
  );
  if (doneMatch) {
    let msg = doneMatch[1];
    msg = unescapeJsonString(msg);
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
  // plan_step — необязательный маркер текущего шага плана (UI-прогресс).
  // Невалидные значения молча дропаем: это косметика, ронять ход из-за
  // неё нельзя.
  if (action.plan_step != null) {
    const ps = Number(action.plan_step);
    if (Number.isInteger(ps) && ps >= 0) action.plan_step = ps;
    else delete action.plan_step;
  }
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

// Бюджет символов для тримминга нативной истории по умолчанию.
const NATIVE_HISTORY_MAX_CHARS = 45_000;

// Тримминг нативной истории: оставляем историю[0] + хвост длиной
// ~maxChars, но границы хвоста выровнены по парам tool-call'ов:
// если хвост начинается с role:tool без предшествующего assistant с
// этим tool_call_id — хвост сдвигается вперёд до следующего
// «безопасного» assistant-сообщения (или до конца).
export function _trimNativeHistory(history, maxChars) {
  const LIMIT = Number.isFinite(maxChars) ? maxChars : NATIVE_HISTORY_MAX_CHARS;
  const total = history.reduce(
    (s, m) => s + String(m.content || "").length,
    0,
  );
  if (total <= LIMIT) return history;

  const first = history[0];
  let end = history.length;
  let chars = 0;
  for (let i = history.length - 1; i >= 1; i--) {
    chars += String(history[i].content || "").length;
    if (chars > LIMIT) break;
    end = i;
  }
  // Выравнивание: хвост не начинается с «сиротского» tool.
  while (
    end < history.length &&
    history[end] &&
    history[end].role === "tool"
  ) {
    end++;
  }
  // Крайний случай: даже последнее сообщение больше лимита (end не
  // сдвинулся) — возвращаем МИНИМАЛЬНЫЙ хвост: первые сообщения до
  // первого превышения бюджета (не всю историю без тримминга).
  if (end >= history.length) {
    let acc = 0;
    let keepEnd = 1;
    for (let i = 1; i < history.length; i++) {
      const len = String(history[i].content || "").length;
      if (acc + len > LIMIT && keepEnd > 1) break;
      acc += len;
      keepEnd = i + 1;
    }
    // Если хвост заканчивается на assistant с tool_calls без tool-ответов —
    // откатываем на сообщение до него (OpenAI требует пару tool_calls+tool).
    while (
      keepEnd > 1 &&
      history[keepEnd - 1] &&
      history[keepEnd - 1].role === "assistant" &&
      Array.isArray(history[keepEnd - 1].tool_calls) &&
      history[keepEnd - 1].tool_calls.length
    ) {
      keepEnd--;
    }
    return [first, ...history.slice(1, keepEnd)];
  }
  return [first, ...history.slice(end)];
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

  // Тримминг истории. Нативные сообщения (assistant с tool_calls и
  // role:tool) нельзя рвать поодиночке — иначе провайдер отклонит
  // запрос (tool_call без результата / результат без вызова).
  // strategy "pairs": хвост обрезается так, чтобы каждый оставшийся
  // assistant.tool_calls имел все свои role:tool-followers.
  const hasNativeMsgs = history.some(
    (m) =>
      m &&
      (m.role === "tool" ||
        (m.role === "assistant" && Array.isArray(m.tool_calls))),
  );
  let trimmed;
  if (history.length <= AGENT_HISTORY_KEEP) {
    trimmed = history;
  } else if (hasNativeMsgs && !isChatMode) {
    // Бюджет — в СИМВОЛАХ (раньше сюда ошибочно передавался AGENT_HISTORY_KEEP=12).
    trimmed = _trimNativeHistory(history, NATIVE_HISTORY_MAX_CHARS);
  } else {
    trimmed = [history[0], ...history.slice(-(AGENT_HISTORY_KEEP - 1))];
  }

  // В CHAT-режиме — короткий system prompt (~800 симв.),
  // в остальных — полный AGENT_SYSTEM_PROMPT (~5 КБ).
  // Нативный tool-calling вычисляется ДО system prompt: в нативном
  // режиме формат ответа задаёт tools-секция запроса, и текстовый
  // JSON-протокол из system prompt не нужен (иначе модель смешивает
  // протоколы).
  let nativeTools = null;
  if (!isChatMode && preferredProvider) {
    try {
      const { buildProviderList } = await import("./ai-providers.js");
      const list = buildProviderList({
        providerConfigs: options.providerConfigs || null,
      });
      const prov = list.find((p) => p.id === preferredProvider);
      if (prov && prov.capabilities?.tools === "native") {
        nativeTools = AGENT_TOOL_SCHEMAS;
      }
    } catch {
      nativeTools = null;
    }
  }

  let systemPrompt;
  if (isChatMode) {
    systemPrompt = AGENT_CHAT_SYSTEM_PROMPT;
  } else if (nativeTools) {
    systemPrompt =
      AGENT_SYSTEM_PROMPT +
      "\n\n═══ ФОРМАТ ОТВЕТА (НАТИВНЫЙ TOOL-CALLING) ═══\n" +
      "В этом запросе инструменты переданы в секции tools. Вызывай их " +
      "через нативный tool-calling (function name + аргументы), НЕ пиши " +
      "JSON-текст {\"action\":...}. Завершение задачи — вызов инструмента " +
      "done с готовым ответом в message. Протокол «ФОРМАТ ОТВЕТА» выше " +
      "в этом режиме НЕ применяется.\n";
  } else {
    systemPrompt = AGENT_SYSTEM_PROMPT;
  }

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
  //
  // Нативный tool-calling: если preferredProvider объявляет
  // capabilities.tools === "native" — передаём схемы инструментов и
  // разбираем tool_calls ответа. Иначе — прежний JSON-текст (fallback).
  // (nativeTools вычислен выше, до построения system prompt.)

  const r = await callAIChat(messages, signal, preferredProvider, {
    ...options,
    operation: "agent-step",
    tools: nativeTools,
  });

  // ─── Нативная ветка: tool_calls ───
  // Выполняется ТОЛЬКО первый tool_call (один шаг = одно действие).
  // Id остальных возвращаются в skippedToolCallIds — фронт напишет для
  // них role:tool с заглушкой, чтобы OpenAI-протокол не рвался.
  if (nativeTools && Array.isArray(r.toolCalls) && r.toolCalls.length) {
    const tc = r.toolCalls[0];
    let action;
    try {
      const args = JSON.parse(tc.args || "{}");
      action = { ...args, action: tc.name };
      validateActionShape(action);
    } catch (e) {
      throw new Error(
        `Некорректный tool-вызов модели (${tc.name}): ${e.message}`,
      );
    }
    return {
      action,
      raw: r.content || "",
      toolCalls: r.toolCalls,
      skippedToolCallIds: r.toolCalls.slice(1).map((t) => t.id || ""),
      native: true,
      reasoning: r.reasoning || "",
      provider: r.provider || "",
      providerName: r.providerName || "",
      model: r.model || "",
    };
  }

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
    toolCalls: [],
    skippedToolCallIds: [],
    native: false,
    reasoning: r.reasoning || "",
    provider: r.provider || "",
    providerName: r.providerName || "",
    model: r.model || "",
  };
}
