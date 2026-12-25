// sources/server/tests.test.js
// Тесты для чистых функций серверного слоя.
// Запуск: node --test sources/server/tests.test.js
// (или: node --test — найдёт все *.test.js)

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  extractAction,
  validateActionShape,
  AGENT_TOOL_SCHEMAS,
  _trimNativeHistory,
} from "./agent.js";
import { parseFilePaths, priorityScore } from "./analysis.js";
import { truncateByChars, emergencyTruncate, extractThinking } from "./ai.js";
import { isNetworkError, isNetworkHard } from "./ai-providers.js";
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
  defineOpenAIModel,
} from "./ai-compat.js";
import { AI_MODELS } from "../ai-models/index.js";

// ─── Нативный tool-calling (ai-compat + схемы агента) ───

test("buildOpenAIRequest: tools добавляются в тело запроса", () => {
  const tools = [
    {
      type: "function",
      function: { name: "read_file", parameters: { type: "object", properties: {} } },
    },
  ];
  const req = buildOpenAIRequest({
    endpoint: "https://x/v1/chat/completions",
    auth: "Bearer k",
    model: "m",
    messages: [{ role: "user", content: "hi" }],
    temperature: 0,
    maxTokens: 100,
    tools,
  });
  const body = JSON.parse(req.body);
  assert.ok(Array.isArray(body.tools));
  assert.equal(body.tools.length, 1);
  assert.equal(body.tools[0].function.name, "read_file");
});

test("buildOpenAIRequest: без tools — поле не добавляется", () => {
  const req = buildOpenAIRequest({
    endpoint: "https://x/v1/chat/completions",
    auth: null,
    model: "m",
    messages: [],
    temperature: 0,
    maxTokens: 100,
  });
  const body = JSON.parse(req.body);
  assert.equal(body.tools, undefined);
});

test("parseOpenAIResponse: tool_calls разбираются", () => {
  const data = {
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            {
              id: "call_1",
              function: {
                name: "read_file",
                arguments: '{"path":"a.js"}',
              },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
    model: "m",
  };
  const parsed = parseOpenAIResponse(data);
  assert.equal(parsed.finishReason, "tool_calls");
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].name, "read_file");
  assert.equal(parsed.toolCalls[0].args, '{"path":"a.js"}');
});

test("parseOpenAIResponse: обычный ответ — toolCalls пустой массив", () => {
  const data = {
    choices: [{ message: { content: "hi" }, finish_reason: "stop" }],
  };
  const parsed = parseOpenAIResponse(data);
  assert.deepEqual(parsed.toolCalls, []);
});

test("defineOpenAIModel: capabilities.tools по умолчанию не native", () => {
  const m = defineOpenAIModel({ id: "t", endpoint: "", model: "m" });
  assert.notEqual(m.capabilities.tools, "native");
});

test("defineOpenAIModel: capabilities.streaming=true сохраняется при своих capabilities", () => {
  // Регресс: spread ...spec не должен затырать дефолт streaming (баг AIAI.BY)
  const m = defineOpenAIModel({
    id: "t2",
    endpoint: "",
    model: "m",
    capabilities: { tools: "native" },
  });
  assert.equal(m.capabilities.streaming, true);
  assert.equal(m.capabilities.tools, "native");
});

test("truncateByChars: при превышении бюджета сохраняется хвост (свежие сообщения)", () => {
  const msgs = [
    { role: "user", content: "s".repeat(500) },
    { role: "user", content: "t".repeat(500) },
    { role: "user", content: "u".repeat(500) },
    { role: "user", content: "LAST" },
  ];
  const out = truncateByChars(msgs, 1200);
  const last = out[out.length - 1];
  assert.equal(last.content, "LAST", "самое свежее сообщение должно сохраняться");
});

test("AGENT_TOOL_SCHEMAS: все действия агента покрыты схемами", () => {
  const names = AGENT_TOOL_SCHEMAS.map((s) => s.function.name);
  const required = [
    "read_file",
    "recall_file",
    "list_dir",
    "find_files",
    "grep",
    "apply_patch",
    "edit_lines",
    "write_file",
    "revert_file",
    "verify_syntax",
    "run_shell",
    "selftest",
    "plan",
    "done",
  ];
  for (const n of required) {
    assert.ok(names.includes(n), `нет схемы для ${n}`);
  }
  // Каждая схема валидна для OpenAI.
  for (const s of AGENT_TOOL_SCHEMAS) {
    assert.equal(s.type, "function");
    assert.ok(typeof s.function.name === "string" && s.function.name);
    assert.ok(s.function.parameters && s.function.parameters.type === "object");
    assert.ok(Array.isArray(s.function.parameters.required));
  }
});

// ─── _trimNativeHistory (нативный tool-calling) ───

test("_trimNativeHistory: короткая история без изменений", () => {
  const h = [
    { role: "user", content: "task" },
    { role: "assistant", content: "", tool_calls: [{ id: "1", name: "read_file", args: "{}" }] },
    { role: "tool", tool_call_id: "1", content: "x".repeat(100) },
  ];
  assert.equal(_trimNativeHistory(h, 45000), h);
});

test("_trimNativeHistory: хвост не начинается с сиротского tool", () => {
  // Длинная история: много tool-сообщений, хвост по лимиту попал бы
  // на role:tool без предшествующего assistant.tool_calls.
  const h = [{ role: "user", content: "task" }];
  for (let i = 0; i < 30; i++) {
    h.push({
      role: "assistant",
      content: "",
      tool_calls: [{ id: String(i), name: "read_file", args: "{}" }],
    });
    h.push({ role: "tool", tool_call_id: String(i), content: "x".repeat(5000) });
  }
  const trimmed = _trimNativeHistory(h, 45000);
  assert.equal(trimmed[0], h[0]);
  // Первый элемент хвоста — не tool.
  assert.notEqual(trimmed[1].role, "tool");
  // Каждый assistant.tool_calls в хвосте имеет своего tool-follower.
  for (let i = 1; i < trimmed.length; i++) {
    const m = trimmed[i];
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      assert.ok(trimmed[i + 1] && trimmed[i + 1].role === "tool");
    }
  }
});

test("_trimNativeHistory: пары assistant.tool_calls + tool сохраняются целиком", () => {
  const h = [{ role: "user", content: "task" }];
  for (let i = 0; i < 20; i++) {
    h.push({
      role: "assistant",
      content: "",
      tool_calls: [{ id: String(i), name: "grep", args: "{}" }],
    });
    h.push({ role: "tool", tool_call_id: String(i), content: "y".repeat(4000) });
  }
  const trimmed = _trimNativeHistory(h, 45000);
  // Длина хвоста ≤ лимита символов (грубо).
  const tailChars = trimmed
    .slice(1)
    .reduce((s, m) => s + String(m.content || "").length, 0);
  assert.ok(tailChars <= 45000 + 8000);
  // Пары не разорваны.
  for (let i = 1; i < trimmed.length; i++) {
    const m = trimmed[i];
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      assert.ok(trimmed[i + 1] && trimmed[i + 1].role === "tool");
    }
  }
});

test("extractAction: чистый JSON", () => {
  const a = extractAction('{"action":"done","message":"ok"}');
  assert.deepEqual(a, { action: "done", message: "ok" });
});

test("extractAction: JSON в ```json-обёртке", () => {
  const a = extractAction('```json\n{"action":"done","message":"hi"}\n```');
  assert.equal(a.action, "done");
  assert.equal(a.message, "hi");
});

test("extractAction: текст с JSON внутри", () => {
  const a = extractAction('Вот ответ: {"action":"done","message":"hi"}');
  assert.equal(a.action, "done");
});

test("extractAction: невалидный ответ → бросает", () => {
  assert.throws(() => extractAction("просто текст"), /JSON-действия/);
});

// ─── validateActionShape ───

test("validateActionShape: done без message → ошибка", () => {
  assert.throws(
    () => validateActionShape({ action: "done" }),
    /message обязательно/,
  );
});

test("validateActionShape: read_file без path → ошибка", () => {
  assert.throws(
    () => validateActionShape({ action: "read_file" }),
    /path обязательно/,
  );
});

test("validateActionShape: apply_patch без patches → ошибка", () => {
  assert.throws(
    () => validateActionShape({ action: "apply_patch", path: "a.js" }),
    /patches обязательно/,
  );
});

test("validateActionShape: валидный read_file", () => {
  const a = validateActionShape({ action: "read_file", path: "a.js" });
  assert.equal(a.path, "a.js");
});

test("validateActionShape: plan_step нормализуется (целое ≥0 остаётся)", () => {
  const a = validateActionShape({
    action: "read_file",
    path: "a.js",
    plan_step: "2",
  });
  assert.equal(a.plan_step, 2);
});

test("validateActionShape: невалидный plan_step молча дропается (ход не роняется)", () => {
  const a = validateActionShape({
    action: "read_file",
    path: "a.js",
    plan_step: -1,
  });
  assert.equal("plan_step" in a, false);
  const b = validateActionShape({
    action: "read_file",
    path: "a.js",
    plan_step: "abc",
  });
  assert.equal("plan_step" in b, false);
});

// ─── parseFilePaths ───

test("parseFilePaths: валидный массив", () => {
  const p = parseFilePaths('["a.js","b.js"]', ["a.js", "b.js", "c.js"]);
  assert.deepEqual(p, ["a.js", "b.js"]);
});

test("parseFilePaths: фильтрует неизвестные", () => {
  const p = parseFilePaths('["a.js","z.js"]', ["a.js", "b.js"]);
  assert.deepEqual(p, ["a.js"]);
});

test("parseFilePaths: пустой ответ", () => {
  const p = parseFilePaths("ничего не подходит", ["a.js"]);
  assert.deepEqual(p, []);
});

// ─── priorityScore ───

test("priorityScore: index.js выше random.js", () => {
  const a = priorityScore({ path: "index.js", size: 1000 });
  const b = priorityScore({ path: "random.js", size: 1000 });
  assert.ok(a > b);
});

test("priorityScore: тесты ниже", () => {
  const a = priorityScore({ path: "foo.test.js", size: 1000 });
  const b = priorityScore({ path: "foo.js", size: 1000 });
  assert.ok(a < b);
});

// ─── truncateByChars / emergencyTruncate ───

test("truncateByChars: не трогает, если укладывается", () => {
  const m = [{ role: "user", content: "hi" }];
  assert.deepEqual(truncateByChars(m, 1000), m);
});

test("truncateByChars: обрезает длинные сообщения", () => {
  const m = [{ role: "user", content: "a".repeat(1000) }];
  const r = truncateByChars(m, 200);
  assert.ok(r[0].content.length < 1000);
  assert.ok(r[0].content.includes("обрезано"));
});

test("emergencyTruncate: сохраняет system + хвост", () => {
  const m = [
    { role: "system", content: "sys" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "u2" },
    { role: "user", content: "u3" },
    { role: "user", content: "u4" },
    { role: "user", content: "u5" },
  ];
  const r = emergencyTruncate(m, 2, 1000);
  assert.equal(r[0].role, "system");
  assert.equal(r.length, 3);
  assert.equal(r[1].content, "u4");
  assert.equal(r[2].content, "u5");
});

// ─── extractThinking ───

test("extractThinking: тег <thinking> выделяется", () => {
  const r = extractThinking("<thinking>думал</thinking>ответ");
  assert.equal(r.reasoning, "думал");
  assert.equal(r.answer, "ответ");
});

test("extractThinking: без тега — всё в answer", () => {
  const r = extractThinking("просто ответ");
  assert.equal(r.reasoning, "");
  assert.equal(r.answer, "просто ответ");
});

test("extractThinking: пустой вход", () => {
  const r = extractThinking("");
  assert.deepEqual(r, { reasoning: "", answer: "" });
});

// ─── isNetworkError / isNetworkHard ───

test("isNetworkError: ECONNREFUSED", () => {
  assert.equal(isNetworkError({ code: "ECONNREFUSED" }), true);
});

test("isNetworkError: обычная ошибка — false", () => {
  assert.equal(isNetworkError(new Error("boom")), false);
});

test("isNetworkHard: ECONNREFUSED → true", () => {
  assert.equal(isNetworkHard({ code: "ECONNREFUSED" }), true);
});

test("isNetworkHard: ECONNRESET → false (soft)", () => {
  assert.equal(isNetworkHard({ code: "ECONNRESET" }), false);
  assert.equal(isNetworkError({ code: "ECONNRESET" }), true);
});

// ─── реестр AI-моделей (selftest моделей) ───

test("AI_MODELS: id уникальны", () => {
  const ids = AI_MODELS.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("AI_MODELS: у всех есть buildRequest / parseResponse", () => {
  for (const m of AI_MODELS) {
    assert.equal(typeof m.buildRequest, "function", `${m.id}: buildRequest`);
    assert.equal(typeof m.parseResponse, "function", `${m.id}: parseResponse`);
  }
});

test("AI_MODELS: не-configurable — endpoint не пустой", () => {
  for (const m of AI_MODELS) {
    if (m.configurable) continue;
    assert.ok(
      typeof m.endpoint === "string" && m.endpoint.length > 0,
      `${m.id}: endpoint должен быть непустым`,
    );
  }
});

test("AI_MODELS: configurable с applyConfig", () => {
  const configurable = AI_MODELS.filter((m) => m.configurable);
  for (const m of configurable) {
    assert.equal(
      typeof m.applyConfig,
      "function",
      `${m.id}: нужен applyConfig для configurable`,
    );
  }
});
