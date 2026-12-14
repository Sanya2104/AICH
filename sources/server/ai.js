// sources/server/ai.js
// AI-провайдеры, fallback, обёртки над чатом.
//
// РЕАЛЬНЫЙ СТАТУС: providerHealth хранит состояние последнего обращения
// к каждому провайдеру:
//   'unknown'  — модель ещё не вызывалась
//   'ok'       — последний запрос успешен
//   'error'    — HTTP 4xx/5xx, некорректный JSON
//   'timeout'  — запрос не уложился в AI_TIMEOUT_MS
//   'empty'    — пустой ответ модели
//   'cooldown' — 429/402 (сервер жив, но лимитит)
//   'offline'  — endpoint недоступен (сетевая ошибка) ИЛИ 3+ подряд
//                ошибки/таймаута. Модель «умерла», не отвечает.
//
// ЛОГИ ИИ: aiLogs — кольцевой буфер (200 записей) последних обращений
// к провайдерам. Каждая попытка в fallback-цепочке = отдельная запись.
//
// ДЕДУПЛИКАЦИЯ ENDPOINT: если модель на endpoint вернула 413 или 400,
// другие модели на том же endpoint пропускаются в этом запросе.
//
// АДАПТИВНАЯ ОБРЕЗКА: при 413 emergencyTruncate режет сообщения по символам.
//
// ═══ НОВОЕ: COOLDOWN ПРИ СЕТЕВЫХ ОШИБКАХ ═══
// ECONNREFUSED / ENOTFOUND / EAI_AGAIN → 1 час (endpoint не существует)
// ECONNRESET / EHOSTUNREACH / ENETUNREACH → 5 минут (временная проблема)

import https from "node:https";
import http from "node:http";
import {
  AI_PROVIDERS,
  AI_TIMEOUT_MS,
  THINKING_INSTRUCTION,
  SYSTEM_PROMPT,
  SINGLE_FILE_CHARS,
  AI_EMERGENCY_KEEP_MSGS,
  AI_EMERGENCY_MAX_CHARS,
  AI_EMERGENCY_MIN_PER_MSG,
  AI_BAD_REQUEST_COOLDOWN_MS,
  AI_NOT_FOUND_COOLDOWN_MS,
  AI_NETWORK_HARD_COOLDOWN_MS,
  AI_NETWORK_SOFT_COOLDOWN_MS,
} from "./config.js";

export const providerCooldowns = new Map();
export const providerHealth = new Map();
export let activeProviderId = null;

// ═══ ЛОГИ ИИ ═══
const AI_LOGS_MAX = 200;
const aiLogs = [];

function _pushAILog(entry) {
  aiLogs.push(entry);
  if (aiLogs.length > AI_LOGS_MAX) {
    aiLogs.splice(0, aiLogs.length - AI_LOGS_MAX);
  }
}

function _logAI({
  provider,
  model,
  operation,
  status,
  latencyMs,
  requestChars,
  responseChars,
  finishReason,
  errorMessage,
  afterTruncateChars,
}) {
  _pushAILog({
    ts: Date.now(),
    providerId: provider?.id || "?",
    providerName: provider?.name || provider?.id || "?",
    model: model || provider?.model || "",
    operation: operation || "chat",
    status,
    latencyMs: latencyMs ?? null,
    requestChars: requestChars ?? 0,
    afterTruncateChars: afterTruncateChars ?? null,
    responseChars: responseChars ?? null,
    finishReason: finishReason ?? null,
    errorMessage: errorMessage ?? null,
  });
}

export function getAILogs(limit = 200) {
  const n = Math.max(1, Math.min(AI_LOGS_MAX, Number(limit) || 200));
  return aiLogs.slice(-n);
}

export function clearAILogs() {
  aiLogs.length = 0;
}

const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ERR_SOCKET_CLOSED",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

// ═══ НОВОЕ: разделение network-ошибок на «жёсткие» и «мягкие» ═══
const NETWORK_HARD_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

const NETWORK_ERROR_RE =
  /socket hang up|enotfound|econnrefused|econnreset|getaddrinfo|network error|unreachable|dns lookup failed|connect etimedout/i;

function isNetworkError(e) {
  if (!e) return false;
  if (e.code && NETWORK_ERROR_CODES.has(e.code)) return true;
  if (NETWORK_ERROR_RE.test(String(e.message || ""))) return true;
  return false;
}

function isNetworkHard(e) {
  if (!e) return false;
  if (e.code && NETWORK_HARD_CODES.has(e.code)) return true;
  if (
    /enotfound|econnrefused|dns lookup failed|getaddrinfo/i.test(
      String(e.message || ""),
    )
  )
    return true;
  return false;
}

export function isProviderAvailable(id) {
  const u = providerCooldowns.get(id);
  return !u || Date.now() > u;
}

export function setCooldown(id, ms) {
  providerCooldowns.set(id, Date.now() + ms);
}

function _updateHealth(id, patch) {
  const prev = providerHealth.get(id) || {};
  providerHealth.set(id, {
    ...prev,
    ...patch,
    lastCheckedAt: Date.now(),
  });
}

function _recordFailure(id, kind, errorMsg, latencyMs) {
  const prev = providerHealth.get(id) || {};
  const newFail = (prev.consecutiveFailures || 0) + 1;

  let status;
  if (kind === "network") {
    status = "offline";
  } else if (newFail >= 3 && (kind === "error" || kind === "timeout")) {
    status = "offline";
  } else {
    status = kind;
  }

  _updateHealth(id, {
    status,
    consecutiveFailures: newFail,
    lastError: errorMsg || null,
    lastLatencyMs: latencyMs ?? null,
  });
}

function _recordSuccess(id, latencyMs) {
  _updateHealth(id, {
    status: "ok",
    consecutiveFailures: 0,
    lastSuccessAt: Date.now(),
    lastError: null,
    lastLatencyMs: latencyMs ?? null,
  });
}

function _recordCooldown(id, errorMsg, latencyMs) {
  _updateHealth(id, {
    status: "cooldown",
    lastError: errorMsg || null,
    lastLatencyMs: latencyMs ?? null,
  });
}

export function getProviderStatusList(options = {}) {
  const now = Date.now();
  const list = [];
  const providers = buildProviderList(options);

  for (const p of providers) {
    const h = providerHealth.get(p.id) || {};
    const cd = providerCooldowns.get(p.id);
    const inCooldown = cd && cd > now;

    list.push({
      id: p.id,
      name: p.id === "freellmapi" ? "FreeLLMAPI (прокси)" : p.name,
      status: h.status || "unknown",
      consecutiveFailures: h.consecutiveFailures || 0,
      available: !inCooldown,
      cooldownLeftMs: inCooldown ? cd - now : 0,
      isActive: activeProviderId === p.id,
      lastCheckedAt: h.lastCheckedAt || null,
      lastSuccessAt: h.lastSuccessAt || null,
      lastError: h.lastError || null,
      lastLatencyMs: h.lastLatencyMs || null,
    });
  }
  return list;
}

function applyThinkingPrompt(messages) {
  if (messages.length && messages[0].role === "system") {
    return [
      {
        role: "system",
        content: messages[0].content + "\n\n" + THINKING_INSTRUCTION,
      },
      ...messages.slice(1),
    ];
  }
  return [{ role: "system", content: THINKING_INSTRUCTION }, ...messages];
}

function extractThinking(text) {
  if (!text) return { reasoning: "", answer: "" };
  const match = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (match)
    return {
      reasoning: match[1].trim(),
      answer: text.replace(/<thinking>[\s\S]*?<\/thinking>/i, "").trim(),
    };
  return { reasoning: "", answer: text };
}

// ═══ Адаптивная обрезка по символам ═══
function truncateByChars(messages, maxChars) {
  const total = messages.reduce(
    (s, m) => s + String(m.content || "").length,
    0,
  );
  if (total <= maxChars) return messages;

  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");
  const systemLen = systemMsg ? String(systemMsg.content || "").length : 0;

  const budget = Math.max(
    AI_EMERGENCY_MIN_PER_MSG * nonSystem.length,
    maxChars - systemLen,
  );
  const perMsg = Math.max(
    AI_EMERGENCY_MIN_PER_MSG,
    Math.floor(budget / Math.max(1, nonSystem.length)),
  );

  const truncated = nonSystem.map((m) => {
    const s = String(m.content || "");
    if (s.length <= perMsg) return m;
    return {
      ...m,
      content: s.slice(0, perMsg) + "\n... [обрезано]",
    };
  });
  return systemMsg ? [systemMsg, ...truncated] : truncated;
}

function emergencyTruncate(
  messages,
  keepMsgs = AI_EMERGENCY_KEEP_MSGS,
  maxChars = AI_EMERGENCY_MAX_CHARS,
) {
  let result;
  if (messages.length <= keepMsgs + 1) {
    result = messages.slice();
  } else {
    const systemMsg = messages.find((m) => m.role === "system");
    const nonSystem = messages.filter((m) => m.role !== "system");
    const tail = nonSystem.slice(-keepMsgs);
    result = systemMsg ? [systemMsg, ...tail] : tail;
  }
  return truncateByChars(result, maxChars);
}

function requestUrl(url, headers, body, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try {
      urlObj = new URL(url);
    } catch {
      return reject(new Error(`Некорректный URL: ${url}`));
    }

    const lib = urlObj.protocol === "https:" ? https : http;
    let settled = false;
    let hardTimeout;

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (hardTimeout) clearTimeout(hardTimeout);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(arg);
    };

    const req = lib.request(
      {
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: "POST",
        headers: {
          ...headers,
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () =>
          finish(resolve, { status: res.statusCode, text: data }),
        );
        res.on("error", (e) => finish(reject, e));
      },
    );

    const onAbort = () => {
      finish(reject, Object.assign(new Error("ABORTED"), { isAborted: true }));
      try {
        req.destroy();
      } catch {}
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }

    hardTimeout = setTimeout(() => {
      finish(reject, new Error("TIMEOUT"));
      try {
        req.destroy();
      } catch {}
    }, timeoutMs);

    req.on("error", (e) => finish(reject, e));

    req.write(body);
    req.end();
  });
}

function buildProviderList(options) {
  const list = AI_PROVIDERS.slice();
  const free = options.freeLlmApi;
  if (free && free.baseUrl && free.apiKey) {
    const base = String(free.baseUrl).replace(/\/+$/, "");
    const endpoint = /\/v1$/i.test(base)
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;
    for (const p of list) {
      if (p.id === "freellmapi") {
        p.endpoint = endpoint;
        p.auth = `Bearer ${free.apiKey}`;
        p.model = free.model || p.model || "openrouter/free";
      }
    }
  }
  return list.filter((p) => {
    if (p.id === "freellmapi" && !p.endpoint) return false;
    return true;
  });
}

export async function callAIWithFallback(
  messages,
  preferredProviderId = null,
  signal = null,
  options = {},
) {
  const {
    thinking = false,
    disabledProviders = [],
    operation = "chat",
  } = options;
  const disabledSet = new Set(
    Array.isArray(disabledProviders) ? disabledProviders : [],
  );

  const providers = buildProviderList(options);

  const activeProviders = providers.filter((p) => !disabledSet.has(p.id));
  if (!activeProviders.length) {
    throw new Error(
      "Все AI-модели отключены в настройках. Включите хотя бы одну модель в разделе Настройки → ИИ.",
    );
  }

  let finalMessages = thinking ? applyThinkingPrompt(messages) : messages;
  const originalChars = finalMessages.reduce(
    (s, m) => s + String(m.content || "").length,
    0,
  );

  const ordered = [...activeProviders].sort((a, b) => {
    if (preferredProviderId) {
      if (a.id === preferredProviderId) return -1;
      if (b.id === preferredProviderId) return 1;
    }
    return a.priority - b.priority;
  });

  const badEndpoints = new Set();
  const errors = [];
  const startTime = Date.now();
  const GLOBAL_FALLBACK_TIMEOUT = 120_000; // было 90_000 — запас под 60с таймаут

  for (const provider of ordered) {
    if (Date.now() - startTime > GLOBAL_FALLBACK_TIMEOUT) {
      errors.push("Превышен общий таймаут fallback-цепочки (2 минуты)");
      break;
    }

    if (badEndpoints.has(provider.endpoint)) {
      errors.push(
        `${provider.name}: пропущен (endpoint уже вернул 413/400 в этом запросе)`,
      );
      continue;
    }

    if (!isProviderAvailable(provider.id)) {
      errors.push(`${provider.name}: в кулдауне`);
      continue;
    }
    if (signal && signal.aborted) {
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      throw err;
    }

    const reqChars = finalMessages.reduce(
      (s, m) => s + String(m.content || "").length,
      0,
    );

    try {
      activeProviderId = provider.id;

      const headers = { "Content-Type": "application/json" };
      if (provider.auth) headers["Authorization"] = provider.auth;

      const body = JSON.stringify({
        model: provider.model,
        messages: finalMessages,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.max_tokens ?? 8192,
      });

      console.log(`[AI] → ${provider.name}`);
      const reqStart = Date.now();
      let response = await requestUrl(
        provider.endpoint,
        headers,
        body,
        AI_TIMEOUT_MS,
        signal,
      );
      const latency = Date.now() - reqStart;
      console.log(`[AI] ← ${provider.name}: HTTP ${response.status}`);

      // ═══ 413: адаптивная обрезка + 1 повтор ═══
      if (response.status === 413) {
        const beforeTrunc = reqChars;
        console.warn(
          `[AI] ${provider.name}: 413 (${beforeTrunc} симв.), аварийная обрезка…`,
        );
        finalMessages = emergencyTruncate(
          finalMessages,
          AI_EMERGENCY_KEEP_MSGS,
          AI_EMERGENCY_MAX_CHARS,
        );
        const afterTrunc = finalMessages.reduce(
          (s, m) => s + String(m.content || "").length,
          0,
        );
        console.warn(
          `[AI] ${provider.name}: обрезано ${beforeTrunc} → ${afterTrunc} симв.`,
        );

        const retryBody = JSON.stringify({
          model: provider.model,
          messages: finalMessages,
          temperature: options.temperature ?? 0.2,
          max_tokens: options.max_tokens ?? 4096,
        });

        response = await requestUrl(
          provider.endpoint,
          headers,
          retryBody,
          AI_TIMEOUT_MS,
          signal,
        );
        console.log(`[AI] ← ${provider.name} (retry): HTTP ${response.status}`);

        if (response.status === 413) {
          setCooldown(provider.id, 5_000);
          badEndpoints.add(provider.endpoint);
          errors.push(
            `${provider.name}: 413 (контекст слишком большой даже после обрезки до ${afterTrunc} симв.)`,
          );
          _recordFailure(
            provider.id,
            "error",
            "413: контекст слишком большой",
            latency,
          );
          _logAI({
            provider,
            model: provider.model,
            operation,
            status: "error",
            latencyMs: latency,
            requestChars: beforeTrunc,
            afterTruncateChars: afterTrunc,
            errorMessage: "413: контекст слишком большой",
          });
          continue;
        }
      }

      // ═══ 400: долгий cooldown + дедупликация endpoint ═══
      if (response.status === 400) {
        setCooldown(provider.id, AI_BAD_REQUEST_COOLDOWN_MS);
        badEndpoints.add(provider.endpoint);
        errors.push(`${provider.name}: HTTP 400 (некорректный запрос)`);
        _recordFailure(
          provider.id,
          "error",
          "HTTP 400 (некорректный запрос)",
          latency,
        );
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: "HTTP 400 (некорректный запрос)",
        });
        continue;
      }

      // ═══ 404: очень долгий cooldown + дедупликация endpoint ═══
      if (response.status === 404) {
        setCooldown(provider.id, AI_NOT_FOUND_COOLDOWN_MS);
        badEndpoints.add(provider.endpoint);
        errors.push(`${provider.name}: HTTP 404 (endpoint не найден)`);
        _recordFailure(
          provider.id,
          "error",
          "HTTP 404 (endpoint не найден)",
          latency,
        );
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: "HTTP 404 (endpoint не найден)",
        });
        continue;
      }

      // ═══ 429 / 402: лимит. Короткий cooldown ═══
      if (response.status === 429 || response.status === 402) {
        setCooldown(provider.id, provider.cooldownMs);
        errors.push(`${provider.name}: ${response.status} лимит`);
        _recordCooldown(provider.id, `${response.status}: лимит`, latency);
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "cooldown",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: `${response.status}: лимит`,
        });
        continue;
      }

      // ═══ 5xx: серверная ошибка. Короткий cooldown ═══
      if (response.status >= 500) {
        setCooldown(provider.id, 15_000);
        errors.push(`${provider.name}: HTTP ${response.status}`);
        _recordFailure(
          provider.id,
          "error",
          `HTTP ${response.status}`,
          latency,
        );
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: `HTTP ${response.status}`,
        });
        continue;
      }

      if (response.status !== 200) {
        errors.push(`${provider.name}: HTTP ${response.status}`);
        _recordFailure(
          provider.id,
          "error",
          `HTTP ${response.status}`,
          latency,
        );
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: `HTTP ${response.status}`,
        });
        continue;
      }

      let data;
      try {
        data = JSON.parse(response.text);
      } catch {
        errors.push(`${provider.name}: некорректный JSON`);
        _recordFailure(provider.id, "error", "некорректный JSON", latency);
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: "некорректный JSON",
        });
        continue;
      }

      const choice = data?.choices?.[0];
      const msg = choice?.message;
      const finishReason = choice?.finish_reason || "";
      const rawContent = msg?.content || "";
      const nativeReasoning =
        msg?.reasoning_content ||
        msg?.reasoning ||
        (Array.isArray(msg?.reasoning_details) &&
          msg.reasoning_details[0]?.text) ||
        "";

      if (!rawContent && !nativeReasoning) {
        errors.push(`${provider.name}: пустой ответ`);
        _recordFailure(provider.id, "empty", "пустой ответ", latency);
        _logAI({
          provider,
          model: data?.model || provider.model,
          operation,
          status: "empty",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: "пустой ответ",
        });
        continue;
      }

      const parsed = extractThinking(rawContent);
      let content = parsed.answer || rawContent;
      const reasoning = thinking
        ? nativeReasoning || parsed.reasoning || ""
        : "";

      if (finishReason === "length") {
        console.warn(
          `[AI] ${provider.name}: ответ обрезан по max_tokens (finish_reason=length)`,
        );
        content =
          content +
          "\n\n---\n⚠️ **[ответ обрезан по лимиту токенов]** " +
          "Модель не успела закончить. Попробуйте:\n" +
          "• Разбить задачу на части\n" +
          "• Уменьшить размер контекста\n" +
          "• Переключить провайдера в настройках";
      }

      providerCooldowns.delete(provider.id);
      _recordSuccess(provider.id, latency);
      _logAI({
        provider,
        model: data?.model || provider.model,
        operation,
        status: "ok",
        latencyMs: latency,
        requestChars: reqChars,
        responseChars: content.length,
        finishReason: finishReason || null,
      });
      return {
        content,
        reasoning,
        provider: provider.id,
        providerName: provider.name,
        model: data?.model || provider.model || "",
        finishReason,
      };
    } catch (e) {
      if (e.isAborted || (signal && signal.aborted)) {
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "aborted",
          requestChars: reqChars,
          errorMessage: "отменено пользователем",
        });
        const err = new Error("Отменено пользователем");
        err.isCancelled = true;
        throw err;
      }
      if (isNetworkError(e)) {
        // ═══ НОВОЕ: cooldown при сетевых ошибках ═══
        // ECONNREFUSED/ENOTFOUND/EAI_AGAIN → 1 час (endpoint не существует)
        // ECONNRESET/EHOSTUNREACH/ENETUNREACH → 5 минут (временная проблема)
        const hard = isNetworkHard(e);
        const cdMs = hard
          ? AI_NETWORK_HARD_COOLDOWN_MS
          : AI_NETWORK_SOFT_COOLDOWN_MS;
        setCooldown(provider.id, cdMs);
        errors.push(
          `${provider.name}: сеть недоступна (${e.code || e.message}) — cooldown ${Math.round(cdMs / 60000)} мин`,
        );
        _recordFailure(provider.id, "network", e.message);
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "network",
          requestChars: reqChars,
          errorMessage: `${e.code || "network"}: ${e.message}`,
        });
      } else if (e.message === "TIMEOUT") {
        errors.push(`${provider.name}: таймаут ${AI_TIMEOUT_MS / 1000}с`);
        _recordFailure(
          provider.id,
          "timeout",
          `таймаут ${AI_TIMEOUT_MS / 1000}с`,
        );
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "timeout",
          requestChars: reqChars,
          errorMessage: `таймаут ${AI_TIMEOUT_MS / 1000}с`,
        });
      } else {
        errors.push(`${provider.name}: ${e.message}`);
        _recordFailure(provider.id, "error", e.message);
        _logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          requestChars: reqChars,
          errorMessage: e.message,
        });
      }
    } finally {
      activeProviderId = null;
    }
  }

  throw new Error(
    `Все AI-провайдеры недоступны или превышен таймаут (контекст ${originalChars} симв.). Попробуйте позже.\n` +
      errors.join("\n"),
  );
}

export async function callAI(
  systemPrompt,
  userPrompt,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];
  return callAIWithFallback(messages, preferredProvider, signal, options);
}

export async function callAIChat(
  messages,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  return callAIWithFallback(messages, preferredProvider, signal, options);
}

export async function askAI(
  prompt,
  code,
  filePath,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  const tryOnce = async (maxChars) => {
    let payloadCode = code || "";
    if (payloadCode.length > maxChars)
      payloadCode = payloadCode.slice(0, maxChars) + "\n// ... (файл обрезан)";
    let userContent = filePath ? `Файл: ${filePath}\n` : "";
    userContent += `Запрос: ${prompt}`;
    if (payloadCode && payloadCode.trim())
      userContent += `\n\nКод:\n\`\`\`\n${payloadCode}\n\`\`\``;
    return callAI(SYSTEM_PROMPT, userContent, signal, preferredProvider, {
      ...options,
      operation: "ask",
    });
  };
  return await tryOnce(SINGLE_FILE_CHARS);
}

export async function summarizeChat(
  messages,
  preferredProvider = null,
  options = {},
) {
  if (!Array.isArray(messages) || !messages.length) return "";
  const history = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map(
      (m) =>
        `${m.role === "user" ? "Пользователь" : "Ассистент"}: ${m.content}`,
    )
    .join("\n\n");
  const prompt =
    "Сожми следующий диалог в краткое summary (5–10 строк). Сохрани: ключевые задачи, имена файлов, " +
    "принятые решения, открытые вопросы. Пиши только summary, без вступлений и пояснений.\n\n" +
    history;
  const r = await callAI(
    "Ты — сжиматель диалогов. Отвечай только текстом summary.",
    prompt,
    null,
    preferredProvider,
    { max_tokens: 2048, ...options, operation: "summarize" },
  );
  return r.content;
}

export async function pingAllProviders(options = {}) {
  const providers = buildProviderList(options);
  await Promise.all(
    providers.map(async (p) => {
      if (!p.endpoint) return;
      if (!isProviderAvailable(p.id)) {
        _updateHealth(p.id, {
          status: "cooldown",
          lastError: "в кулдауне",
        });
        return;
      }
      const reqStart = Date.now();
      const pingBody = JSON.stringify({
        model: p.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        temperature: 0,
      });
      try {
        const headers = { "Content-Type": "application/json" };
        if (p.auth) headers["Authorization"] = p.auth;
        const res = await requestUrl(
          p.endpoint,
          headers,
          pingBody,
          15_000,
          null,
        );
        const latency = Date.now() - reqStart;
        if (res.status === 200) {
          _recordSuccess(p.id, latency);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "ok",
            latencyMs: latency,
            requestChars: pingBody.length,
            responseChars: res.text.length,
          });
        } else if (res.status === 429 || res.status === 402) {
          setCooldown(p.id, p.cooldownMs);
          _recordCooldown(p.id, `${res.status}: лимит`, latency);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "cooldown",
            latencyMs: latency,
            requestChars: pingBody.length,
            errorMessage: `${res.status}: лимит`,
          });
        } else if (res.status === 400) {
          setCooldown(p.id, AI_BAD_REQUEST_COOLDOWN_MS);
          _recordFailure(p.id, "error", "HTTP 400", latency);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingBody.length,
            errorMessage: "HTTP 400",
          });
        } else if (res.status === 404) {
          setCooldown(p.id, AI_NOT_FOUND_COOLDOWN_MS);
          _recordFailure(p.id, "error", "HTTP 404", latency);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingBody.length,
            errorMessage: "HTTP 404",
          });
        } else {
          _recordFailure(p.id, "error", `HTTP ${res.status}`, latency);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingBody.length,
            errorMessage: `HTTP ${res.status}`,
          });
        }
      } catch (e) {
        if (isNetworkError(e)) {
          const hard = isNetworkHard(e);
          setCooldown(
            p.id,
            hard ? AI_NETWORK_HARD_COOLDOWN_MS : AI_NETWORK_SOFT_COOLDOWN_MS,
          );
          _recordFailure(p.id, "network", e.message);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "network",
            requestChars: pingBody.length,
            errorMessage: `${e.code || "network"}: ${e.message}`,
          });
        } else if (e.message === "TIMEOUT") {
          _recordFailure(p.id, "timeout", "таймаут ping (15с)");
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "timeout",
            requestChars: pingBody.length,
            errorMessage: "таймаут ping (15с)",
          });
        } else {
          _recordFailure(p.id, "error", e.message);
          _logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            requestChars: pingBody.length,
            errorMessage: e.message,
          });
        }
      }
    }),
  );
  return getProviderStatusList(options);
}
