// sources/server/tests.test.js
// Тесты для чистых функций серверного слоя.
// Запуск: node --test sources/server/tests.test.js
// (или: node --test — найдёт все *.test.js)

import { test } from "node:test";
import assert from "node:assert/strict";

import { extractAction, validateActionShape } from "./agent.js";
import { parseFilePaths, priorityScore } from "./analysis.js";
import { truncateByChars, emergencyTruncate, extractThinking } from "./ai.js";
import { isNetworkError, isNetworkHard } from "./ai-providers.js";
import { AI_MODELS } from "../ai-models/index.js";

// ─── extractAction ───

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
