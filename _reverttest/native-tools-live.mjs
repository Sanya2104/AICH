// Живой прогон нативного tool-calling через локальный фейковый
// OpenAI-сервер: весь конвейер agentStep (buildRequest → HTTP →
// parseResponse → нативная ветка agent.js).
// Запуск: node _reverttest/native-tools-live.mjs

import http from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { AI_MODELS } from "../sources/ai-models/index.js";
import { defineOpenAIModel } from "../sources/server/ai-compat.js";
import { agentStep } from "../sources/server/agent.js";

let fails = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) fails++;
};

// ─── Фейковый OpenAI-сервер ───
// Режимы: "tool_calls" — нативный ответ; "json" — текстовый JSON-ответ.
let mode = "tool_calls";
let lastRequestBody = null;

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    lastRequestBody = JSON.parse(body || "{}");
    res.setHeader("Content-Type", "application/json");
    if (mode === "tool_calls") {
      res.end(
        JSON.stringify({
          model: "fake-gpt",
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call_abc123",
                    type: "function",
                    function: {
                      name: "read_file",
                      arguments: JSON.stringify({ path: "sources/js/send.js" }),
                    },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
      );
    } else {
      res.end(
        JSON.stringify({
          model: "fake-gpt",
          choices: [
            {
              message: {
                content: '{"action":"done","message":"Привет!"}',
              },
              finish_reason: "stop",
            },
          ],
        }),
      );
    }
  });
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// ─── Тестовая модель в реестре ───
// Через defineOpenAIModel — иначе нет buildRequest/parseResponse и
// buildProviderList пропустит её мимо (fallback на реальную модель).
// ВАЖНО: endpoint ЗАХВАТЫВАЕТСЯ по значению при создании (buildRequest
// из defineOpenAIModel использует this.endpoint только при создании
// обёртки? нет — this.endpoint читается в момент вызова, НО клон из
// buildProviderList создаётся заново на каждый agentStep; тем не менее
// для смены URL безопаснее пересоздавать модель).
function makeTestModel(endpoint) {
  return defineOpenAIModel({
    id: "fake-native",
    name: "Fake Native",
    priority: 0,
    cooldownMs: 1000,
    endpoint,
    auth: null,
    model: "fake-gpt",
    capabilities: { tools: "native", streaming: true },
  });
}
let testModel = makeTestModel(`http://127.0.0.1:${port}/v1/chat/completions`);
AI_MODELS.push(testModel);

const root = await mkdtemp(path.join(tmpdir(), "aich-native-"));
await writeFile(path.join(root, "a.txt"), "hello\n", "utf-8");

try {
  // ═══ 1. Нативный режим: tool_calls → action ═══
  mode = "tool_calls";
  const r1 = await agentStep(
    root,
    [{ role: "user", content: "Прочитай a.txt" }],
    "fake-native",
    null,
    { task: "Прочитай a.txt", taskKind: "agent" },
  );
  check("нативный ответ распознан", r1.native === true);
  check("action из tool_calls", r1.action && r1.action.action === "read_file", JSON.stringify(r1.action));
  check("path из аргументов", r1.action.path === "sources/js/send.js");
  check("tool_calls проброшены", Array.isArray(r1.toolCalls) && r1.toolCalls.length === 1);

  // Тело запроса содержит tools-схемы.
  check(
    "в запросе есть tools",
    Array.isArray(lastRequestBody.tools) && lastRequestBody.tools.length >= 14,
    `tools=${lastRequestBody.tools ? lastRequestBody.tools.length : 0}`,
  );
  const names = (lastRequestBody.tools || []).map((t) => t.function.name);
  check("схема read_file в запросе", names.includes("read_file"));
  check("схема done в запросе", names.includes("done"));

  // System prompt содержит нативную подсказку.
  const sys = (lastRequestBody.messages || []).find((m) => m.role === "system");
  check(
    "system prompt с нативной подсказкой",
    sys && sys.content.includes("НАТИВНЫЙ TOOL-CALLING"),
  );

  // ═══ 2. Fallback: модель вернула текстовый JSON (без tool_calls) ═══
  mode = "json";
  const r2 = await agentStep(
    root,
    [{ role: "user", content: "Скажи привет" }],
    "fake-native",
    null,
    { task: "Скажи привет", taskKind: "agent" },
  );
  check("json-ответ обработан (native=false)", r2.native === false);
  check("action из JSON-текста", r2.action && r2.action.action === "done");
  check("message из JSON-текста", r2.action.message === "Привет!");

  // ═══ 3. Нативная модель + tools в запросе, но ответ = done tool_call ═══
  mode = "tool_calls";
  // Отдельный сервер, отдающий done tool_call.
  const server2 = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      lastRequestBody = JSON.parse(body || "{}");
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          model: "fake-gpt",
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call_done",
                    type: "function",
                    function: {
                      name: "done",
                      arguments: JSON.stringify({ message: "Готово." }),
                    },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
      );
    });
  });
  await new Promise((r) => server2.listen(0, "127.0.0.1", r));
  // Пересоздаём модель с новым endpoint (URL захватывается при создании).
  AI_MODELS.splice(AI_MODELS.indexOf(testModel), 1);
  testModel = makeTestModel(`http://127.0.0.1:${server2.address().port}/v1/chat/completions`);
  AI_MODELS.push(testModel);
  const r3 = await agentStep(
    root,
    [{ role: "user", content: "Закончи" }],
    "fake-native",
    null,
    { task: "Закончи", taskKind: "agent" },
  );
  check("done через tool_calls", r3.native === true && r3.action.action === "done" && r3.action.message === "Готово.");
  server2.close();

  // ═══ 4. История с tool-сообщениями не рвётся триммером ═══
  const longHistory = [{ role: "user", content: "task" }];
  for (let i = 0; i < 15; i++) {
    longHistory.push({
      role: "assistant",
      content: "",
      tool_calls: [{ id: String(i), name: "read_file", args: "{}" }],
    });
    longHistory.push({ role: "tool", tool_call_id: String(i), content: "z".repeat(4000) });
  }
  mode = "tool_calls";
  // Возвращаем модель на основной сервер.
  AI_MODELS.splice(AI_MODELS.indexOf(testModel), 1);
  testModel = makeTestModel(`http://127.0.0.1:${port}/v1/chat/completions`);
  AI_MODELS.push(testModel);
  const r4 = await agentStep(root, longHistory, "fake-native", null, {
    task: "task",
    taskKind: "agent",
  });
  const msgs = lastRequestBody.messages || [];
  // Каждый assistant.tool_calls в отправленных сообщениях имеет tool-follower.
  let pairsOk = true;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      const nxt = msgs[i + 1];
      if (!nxt || nxt.role !== "tool") { pairsOk = false; break; }
    }
    if (m.role === "tool") {
      // у tool должен быть предшествующий assistant с этим id
      const prev = msgs[i - 1];
      if (!prev || prev.role !== "assistant" || !Array.isArray(prev.tool_calls)) { pairsOk = false; break; }
    }
  }
  check("пары tool_calls ↔ tool целы в отправленной истории", pairsOk);
  check("длинная нативная история обработана", r4.native === true);
} finally {
  server.close();
  const idx = AI_MODELS.indexOf(testModel);
  if (idx >= 0) AI_MODELS.splice(idx, 1);
  await rm(root, { recursive: true, force: true });
}

console.log(fails ? `FAILS: ${fails}` : "ALL OK");
process.exit(fails ? 1 : 0);
