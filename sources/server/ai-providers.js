// sources/server/ai-providers.js
// Провайдеры, health/cooldowns/логи, HTTP-запросы и ping.
// Список моделей — в sources/ai-models/ (реестр), здесь — рантайм-логика.
// Основной fallback-цикл — в ai.js.

import https from "node:https";
import http from "node:http";
import { AI_MODELS } from "../ai-models/index.js";

export const providerCooldowns = new Map();
export const providerHealth = new Map();

export const aiState = {
  activeProviderId: null,
};

// ═══ ЛОГИ ИИ ═══
const AI_LOGS_MAX = 200;
const aiLogs = [];

function pushAILog(entry) {
  aiLogs.push(entry);
  if (aiLogs.length > AI_LOGS_MAX) {
    aiLogs.splice(0, aiLogs.length - AI_LOGS_MAX);
  }
}

export function logAI({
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
  pushAILog({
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

const NETWORK_HARD_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

const NETWORK_ERROR_RE =
  /socket hang up|enotfound|econnrefused|econnreset|getaddrinfo|network error|unreachable|dns lookup failed|connect etimedout/i;

export function isNetworkError(e) {
  if (!e) return false;
  if (e.code && NETWORK_ERROR_CODES.has(e.code)) return true;
  if (NETWORK_ERROR_RE.test(String(e.message || ""))) return true;
  return false;
}

export function isNetworkHard(e) {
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

function updateHealth(id, patch) {
  const prev = providerHealth.get(id) || {};
  providerHealth.set(id, {
    ...prev,
    ...patch,
    lastCheckedAt: Date.now(),
  });
}

export function recordFailure(id, kind, errorMsg, latencyMs) {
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

  updateHealth(id, {
    status,
    consecutiveFailures: newFail,
    lastError: errorMsg || null,
    lastLatencyMs: latencyMs ?? null,
  });
}

export function recordSuccess(id, latencyMs) {
  updateHealth(id, {
    status: "ok",
    consecutiveFailures: 0,
    lastSuccessAt: Date.now(),
    lastError: null,
    lastLatencyMs: latencyMs ?? null,
  });
}

export function recordCooldown(id, errorMsg, latencyMs) {
  updateHealth(id, {
    status: "cooldown",
    lastError: errorMsg || null,
    lastLatencyMs: latencyMs ?? null,
  });
}

function displayName(p) {
  return p.icon ? `${p.icon} ${p.name}` : p.name;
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
      name: displayName(p),
      status: h.status || "unknown",
      consecutiveFailures: h.consecutiveFailures || 0,
      available: !inCooldown,
      cooldownLeftMs: inCooldown ? cd - now : 0,
      isActive: aiState.activeProviderId === p.id,
      lastCheckedAt: h.lastCheckedAt || null,
      lastSuccessAt: h.lastSuccessAt || null,
      lastError: h.lastError || null,
      lastLatencyMs: h.lastLatencyMs || null,
    });
  }
  return list;
}

// Кап размера ответа провайдера (страховка от зависшего/взломанного
// сервера, льющего бесконечный поток): при превышении обрываем соединение.
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

export function requestUrl(url, headers, body, timeoutMs, signal) {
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
        let bytes = 0;
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > MAX_RESPONSE_BYTES) {
            finish(
              reject,
              new Error(
                `Ответ провайдера слишком большой (> ${MAX_RESPONSE_BYTES / 1024 / 1024} МБ)`,
              ),
            );
            try {
              req.destroy();
            } catch {}
            return;
          }
          data += chunk;
        });
        // headers пробрасываем клиенту: нужен для Retry-After при 429.
        res.on("end", () =>
          finish(resolve, {
            status: res.statusCode,
            text: data,
            headers: res.headers,
          }),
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

// ═══════════════════════════════════════════════════════════════════
// Стриминговый HTTP-запрос (SSE).
// Возвращает { status, text, contentType }. Пока идёт поток —
// вызывает onLine(line) для каждой строки (включая "data: ...").
// Таймаут сбрасывается на каждом чанке — длинные ответы не отваливаются,
// пока данные идут. Если данных нет timeoutMs — reject TIMEOUT.
// hardLimitMs (опционально) — ЖЁСТКИЙ верхний лимит суммарного времени
// стрима: таймаут на чанках его не продлевает. По превышении — reject
// STREAM_TIMEOUT и обрыв соединения (управление уходит fallback-цепочке).
// ═══════════════════════════════════════════════════════════════════
export function requestUrlStream(
  url,
  headers,
  body,
  timeoutMs,
  signal,
  onLine,
  hardLimitMs = null,
) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try {
      urlObj = new URL(url);
    } catch {
      return reject(new Error(`Некорректный URL: ${url}`));
    }

    const lib = urlObj.protocol === "https:" ? https : http;
    let settled = false;
    let hardTimeout = null;
    let hardTimer = null;
    let buffer = "";
    let totalText = "";
    let req = null;

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (hardTimeout) clearTimeout(hardTimeout);
      if (hardTimer) clearTimeout(hardTimer);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(arg);
    };

    const resetTimeout = () => {
      if (hardTimeout) clearTimeout(hardTimeout);
      hardTimeout = setTimeout(() => {
        finish(reject, new Error("TIMEOUT"));
        try {
          if (req) req.destroy();
        } catch {}
      }, timeoutMs);
    };

    // Жёсткий лимит суммарного времени стрима (не сбрасывается чанками).
    if (hardLimitMs && hardLimitMs > 0) {
      hardTimer = setTimeout(() => {
        finish(reject, new Error("STREAM_TIMEOUT"));
        try {
          if (req) req.destroy();
        } catch {}
      }, hardLimitMs);
    }

    const processLine = (line) => {
      resetTimeout();
      totalText += line + "\n";
      try {
        onLine(line);
      } catch (e) {
        console.warn("[requestUrlStream] onLine error:", e.message);
      }
    };

    const onAbort = () => {
      finish(reject, Object.assign(new Error("ABORTED"), { isAborted: true }));
      try {
        if (req) req.destroy();
      } catch {}
    };

    req = lib.request(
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
        let bytes = 0;
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > MAX_RESPONSE_BYTES) {
            finish(
              reject,
              new Error(
                `Стрим провайдера слишком большой (> ${MAX_RESPONSE_BYTES / 1024 / 1024} МБ)`,
              ),
            );
            try {
              req.destroy();
            } catch {}
            return;
          }
          buffer += chunk;
          let nl;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).replace(/\r$/, "");
            buffer = buffer.slice(nl + 1);
            processLine(line);
          }
        });
        res.on("end", () => {
          if (buffer.trim()) processLine(buffer.replace(/\r$/, ""));
          finish(resolve, {
            status: res.statusCode,
            text: totalText,
            contentType: res.headers["content-type"] || "",
          });
        });
        res.on("error", (e) => finish(reject, e));
      },
    );

    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }

    resetTimeout();

    req.on("error", (e) => finish(reject, e));

    req.write(body);
    req.end();
  });
}

// Возвращает массив моделей (клоны) с применёнными конфигами.
export function buildProviderList(options = {}) {
  const configs = options.providerConfigs || {};
  const list = AI_MODELS.map((p) => ({ ...p }));

  for (const p of list) {
    if (!p.configurable || typeof p.applyConfig !== "function") continue;
    const cfg = configs[p.configurable.key];
    if (!cfg) continue;
    const updated = p.applyConfig(cfg);
    if (!updated) continue;
    if (updated.endpoint) p.endpoint = updated.endpoint;
    if (updated.auth !== undefined) p.auth = updated.auth;
    if (updated.model) p.model = updated.model;
  }

  return list.filter((p) => !p.configurable || p.endpoint);
}

// ═══════════════════════════════════════════════════════════════════
// Пинг моделей — ЧИСТАЯ ДИАГНОСТИКА. Без cooldown.
// ═══════════════════════════════════════════════════════════════════
export async function pingAllProviders(options = {}) {
  const providers = buildProviderList(options);
  await Promise.all(
    providers.map(async (p) => {
      if (!p.endpoint) return;

      // ВАЖНО: диагностика НЕ снимает кулдаун до пинга. Кулдаун
      // снимается только после успешного ответа 200 (legitimate heal).

      const reqStart = Date.now();
      let pingReq;
      try {
        pingReq = p.buildRequest({
          messages: [{ role: "user", content: "ping" }],
          temperature: 0,
          maxTokens: 1,
        });
      } catch {
        return;
      }

      try {
        const res = await requestUrl(
          pingReq.endpoint,
          pingReq.headers,
          pingReq.body,
          15_000,
          null,
        );
        const latency = Date.now() - reqStart;
        if (res.status === 200) {
          // Пинг успешен — кулдаун можно снять (провайдер жив).
          providerCooldowns.delete(p.id);
          recordSuccess(p.id, latency);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "ok",
            latencyMs: latency,
            requestChars: pingReq.body.length,
            responseChars: res.text.length,
          });
        } else if (res.status === 429 || res.status === 402) {
          recordFailure(p.id, "error", `${res.status}: лимит`, latency);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingReq.body.length,
            errorMessage: `${res.status}: лимит`,
          });
        } else if (res.status === 400) {
          recordFailure(p.id, "error", "HTTP 400", latency);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingReq.body.length,
            errorMessage: "HTTP 400",
          });
        } else if (res.status === 404) {
          recordFailure(p.id, "error", "HTTP 404", latency);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingReq.body.length,
            errorMessage: "HTTP 404",
          });
        } else {
          recordFailure(p.id, "error", `HTTP ${res.status}`, latency);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            latencyMs: latency,
            requestChars: pingReq.body.length,
            errorMessage: `HTTP ${res.status}`,
          });
        }
      } catch (e) {
        if (isNetworkError(e)) {
          recordFailure(p.id, "network", e.message);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "network",
            requestChars: pingReq.body.length,
            errorMessage: `${e.code || "network"}: ${e.message}`,
          });
        } else if (e.message === "TIMEOUT") {
          recordFailure(p.id, "timeout", "таймаут ping (15с)");
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "timeout",
            requestChars: pingReq.body.length,
            errorMessage: "таймаут ping (15с)",
          });
        } else {
          recordFailure(p.id, "error", e.message);
          logAI({
            provider: p,
            model: p.model,
            operation: "ping",
            status: "error",
            requestChars: pingReq.body.length,
            errorMessage: e.message,
          });
        }
      }
    }),
  );
  return getProviderStatusList(options);
}
