// sources/server/ai.js
// Основной fallback-цикл по провайдерам + обёртки askAI / summarizeChat.
// Поддерживает стриминг (SSE) для chat-режима: stream:true + onDelta.
// Стриминг включается только при thinking:false — иначе <thinking>-тег
// разрезался бы посреди потока (обработка в extractThinking в конце).
// Провайдеры, health/cooldowns/логи, HTTP и ping — в ai-providers.js.

import {
  AI_TIMEOUT_MS,
  THINKING_INSTRUCTION,
  SYSTEM_PROMPT,
  SINGLE_FILE_CHARS,
  MAX_TOTAL_CONTEXT_CHARS,
  AI_EMERGENCY_KEEP_MSGS,
  AI_EMERGENCY_MAX_CHARS,
  AI_BAD_REQUEST_COOLDOWN_MS,
  AI_NOT_FOUND_COOLDOWN_MS,
  AI_NETWORK_HARD_COOLDOWN_MS,
  AI_NETWORK_SOFT_COOLDOWN_MS,
} from "./config.js";
import {
  providerCooldowns,
  aiState,
  isNetworkError,
  isNetworkHard,
  isProviderAvailable,
  setCooldown,
  recordFailure,
  recordSuccess,
  recordCooldown,
  logAI,
  requestUrl,
  requestUrlStream,
  buildProviderList,
  getProviderStatusList,
  pingAllProviders,
  getAILogs,
  clearAILogs,
} from "./ai-providers.js";

export { getProviderStatusList, pingAllProviders, getAILogs, clearAILogs };

// Жёсткий верхний лимит суммарного времени одного стрима. Таймаут
// requestUrlStream сбрасывается на каждом чанке, поэтому «залипший»
// провайдер, льющий данные по капле, мог бы держать стрим вечно.
// По превышении стрим обрывается (STREAM_TIMEOUT) и управление уходит
// fallback-цепочке следующего провайдера.
const HARD_STREAM_LIMIT_MS = 15 * 60_000;

// Счётчик конкурентных вызовов на провайдера: aiState.activeProviderId
// обнуляется в finally только когда последний конкурентный вызов этого
// провайдера завершился (иначе finally одного вызова стирал бы активного
// провайдера другого параллельного запроса).
const providerActiveCounts = new Map();

function acquireProvider(providerId) {
  providerActiveCounts.set(
    providerId,
    (providerActiveCounts.get(providerId) || 0) + 1,
  );
  aiState.activeProviderId = providerId;
}

function releaseProvider(providerId) {
  const c = (providerActiveCounts.get(providerId) || 1) - 1;
  if (c <= 0) providerActiveCounts.delete(providerId);
  else providerActiveCounts.set(providerId, c);
  if (
    aiState.activeProviderId === providerId &&
    !providerActiveCounts.has(providerId)
  ) {
    aiState.activeProviderId = null;
  }
}

const ZERO_TEMP_OPERATIONS = new Set([
  "agent-step",
  "ask",
  "analyze-project",
  "analyze-project-full",
  "summarize",
]);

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

export function extractThinking(text) {
  if (!text) return { reasoning: "", answer: "" };
  // Все блоки <thinking>, не только первый: хвостовые блоки не должны
  // оставаться в answer (баг при множественных thinking-секциях).
  const blocks = [...String(text).matchAll(/<thinking>([\s\S]*?)<\/thinking>/gi)];
  if (!blocks.length) return { reasoning: "", answer: text };
  const reasoning = blocks
    .map((b) => String(b[1] || "").trim())
    .filter(Boolean)
    .join("\n\n");
  const answer = String(text)
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .trim();
  return { reasoning, answer };
}

// Retry-After (429): секунды или HTTP-дата → мс. Cap 15 минут — иначе
// провайдер с кривым заголовком Could get the provider stuck forever.
const RETRY_AFTER_MAX_MS = 15 * 60_000;
export function parseRetryAfterMs(headers) {
  try {
    const raw = headers && (headers["retry-after"] || headers["Retry-After"]);
    if (raw == null || raw === "") return 0;
    const s = String(raw).trim();
    let ms = NaN;
    if (/^\d+$/.test(s)) {
      ms = Number(s) * 1000;
    } else {
      const t = Date.parse(s);
      if (Number.isFinite(t)) ms = t - Date.now();
    }
    if (!Number.isFinite(ms) || ms <= 0) return 0;
    return Math.min(ms, RETRY_AFTER_MAX_MS);
  } catch {
    return 0;
  }
}

export function truncateByChars(messages, maxChars) {
  const total = messages.reduce(
    (s, m) => s + String(m.content || "").length,
    0,
  );
  if (total <= maxChars) return messages;

  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");
  const systemLen = systemMsg ? String(systemMsg.content || "").length : 0;

  // system сохраняется целиком; если system сам больше maxChars — режем и его,
  // иначе oversized system уходит провайдеру как есть (413).
  const SUFFIX = "\n... [обрезано]";
  const MIN_KEEP = 64; // минимальный осмысленный кусок на сообщение
  // Бюджет для не-system сообщений: общий лимит минус system.
  let available = maxChars - systemLen;
  if (available <= SUFFIX.length + MIN_KEEP) {
    // Некуда поставить ни одного сообщения — оставляем только system,
    // при необходимости обрезая его под общий лимит.
    if (!systemMsg) return [];
    const s = String(systemMsg.content || "");
    if (s.length <= maxChars) return [systemMsg];
    return [
      {
        ...systemMsg,
        content: s.slice(0, Math.max(0, maxChars - SUFFIX.length)) + SUFFIX,
      },
    ];
  }
  available -= SUFFIX.length; // резерв под суффиксы обрезки

  let msgs = nonSystem;
  // Приоритет — обрезать старые сообщения: дропаем самых старых, пока каждому
  // из оставшихся не хватит хотя бы MIN_KEEP символов.
  while (msgs.length > 1 && msgs.length * MIN_KEEP > available) {
    msgs = msgs.slice(1);
  }
  const perMsg = Math.floor(available / Math.max(1, msgs.length));
  const truncated = msgs.map((m) => {
    const s = String(m.content || "");
    if (s.length <= perMsg) return m;
    return {
      ...m,
      content: s.slice(0, Math.max(0, perMsg - SUFFIX.length)) + SUFFIX,
    };
  });
  const out = systemMsg ? [systemMsg, ...truncated] : truncated;

  // ЖЁСТКИЙ CAP: суммарная длина (с system) не должна превышать maxChars.
  // Жертвы — СТАРЫЕ сообщения (самое старое режется/дропается первым);
  // внутри сообщения сохраняется начало, хвост (свежие сообщения) уцелевает —
  // иначе терялся самый актуальный контекст запроса.
  const lenOf = (arr) =>
    arr.reduce((s, m) => s + String(m.content || "").length, 0);
  let guard = 0;
  while (lenOf(out) > maxChars && guard++ < 500) {
    if (!out.length) break;
    // Первый не-system индекс — самое старое из сохранённых сообщений.
    const idx = out.findIndex((m) => m.role !== "system");
    if (idx === -1) {
      // остаётся только system — режем его под лимит
      const s = String(out[0].content || "");
      out[0] = {
        ...out[0],
        content: s.slice(0, Math.max(0, maxChars - SUFFIX.length)) + SUFFIX,
      };
      break;
    }
    const s = String(out[idx].content || "");
    if (s.length > SUFFIX.length + MIN_KEEP) {
      out[idx] = {
        ...out[idx],
        content: s.slice(0, Math.max(0, s.length - (lenOf(out) - maxChars))) + SUFFIX,
      };
    } else {
      out.splice(idx, 1);
    }
  }
  return out;
}

export function emergencyTruncate(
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

function reportFailure({
  provider,
  operation,
  reqChars,
  latency,
  errors,
  errorMessage,
  status,
  recordKind,
  cooldownMs,
  logExtra,
}) {
  if (cooldownMs) setCooldown(provider.id, cooldownMs);
  errors.push(`${provider.name}: ${errorMessage}`);
  if (recordKind === "cooldown") {
    recordCooldown(provider.id, errorMessage, latency);
  } else {
    recordFailure(provider.id, recordKind, errorMessage, latency);
  }
  logAI({
    provider,
    model: provider.model,
    operation,
    status,
    latencyMs: latency,
    requestChars: reqChars,
    errorMessage,
    ...logExtra,
  });
}

// Стриминговый запрос к одному провайдеру.
// Возвращает { res, content, reasoning, finishReason, model, sawSSE, anyEmitted }.
// При сетевой ошибке/таймауте, если уже были отданы дельты — шлёт {reset:true}
// и пробрасывает исключение (outer catch сделает cooldown и попробует
// следующего провайдера с чистого листа).
async function tryProviderStream(
  provider,
  messages,
  temperature,
  maxTokens,
  signal,
  onDelta,
  tools = null,
) {
  const req = provider.buildRequest({
    messages,
    temperature,
    maxTokens,
    stream: true,
    tools,
  });

  // Ранний сигнал «оборвано по лимиту токенов»: finish_reason приходит в
  // последнем chunk'е; если caller передал onMeta — эмитим сразу, не дожидаясь
  // конца стрима (ipc.js по этому сигналу запускает авто-продолжение).
  const wantMeta = typeof onDelta === "function" && onDelta.length >= 2;
  const emitMeta = () => {
    if (!wantMeta) return;
    try {
      onDelta(null, { finishReason, model });
    } catch {}
  };

  let content = "";
  let reasoning = "";
  let finishReason = "";
  let model = "";
  let sawSSE = false;
  let anyEmitted = false;
  // Ошибки, пришедшие ЧЕРЕЗ стрим при HTTP 200 ({"error":{...}} внутри
  // SSE). Раньше такой чанк молча отбрасывался → «пустой ответ» вместо
  // кулдауна и перехода к следующему провайдеру.
  const streamErrors = [];
  const onLine = (line) => {
    if (!line.startsWith("data:")) return;
    sawSSE = true;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      const parsed = JSON.parse(data);
      const delta = provider.parseStreamChunk?.(parsed);
      if (!delta) return;
      if (delta.streamError) {
        streamErrors.push(delta.streamError);
        return;
      }
      if (delta.model) model = delta.model;
      if (delta.finishReason) {
        finishReason = delta.finishReason;
        if (finishReason === "length") emitMeta();
      }
      if (delta.contentDelta) {
        content += delta.contentDelta;
        if (onDelta) {
          anyEmitted = true;
          onDelta({ contentDelta: delta.contentDelta });
        }
      }
      if (delta.reasoningDelta) {
        reasoning += delta.reasoningDelta;
        if (onDelta) {
          anyEmitted = true;
          onDelta({ reasoningDelta: delta.reasoningDelta });
        }
      }
    } catch {
      // битая строка — пропускаем
    }
  };

  try {
    const res = await requestUrlStream(
      req.endpoint,
      req.headers,
      req.body,
      AI_TIMEOUT_MS,
      signal,
      onLine,
      HARD_STREAM_LIMIT_MS,
    );
    // Стрим «успешен» по HTTP, но upstream вернул ошибку в теле SSE и
    // ничего не сгенерировал — считаем это ошибкой провайдера.
    if (!content && !reasoning && streamErrors.length) {
      throw new Error(
        `провайдер вернул ошибку в стриме: ${streamErrors[0]}`,
      );
    }
    return { res, content, reasoning, finishReason, model, sawSSE, anyEmitted };
  } catch (e) {
    if (anyEmitted && onDelta) {
      try {
        onDelta({ reset: true });
      } catch {}
    }
    throw e;
  }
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
    stream = false,
    onDelta = null,
    tools = null,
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
  const GLOBAL_FALLBACK_TIMEOUT = 120_000;

  const isStructuredOperation = ZERO_TEMP_OPERATIONS.has(operation);
  const tempFor = (provider) =>
    isStructuredOperation
      ? 0
      : (options.temperature ?? provider.temperature ?? 0.2);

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
      acquireProvider(provider.id);

      const temperature = tempFor(provider);
      const maxTokens = options.max_tokens ?? provider.maxTokens ?? 8192;
      // Нативные tools поддерживаются только в не-стрим запросах.
      const useTools =
        Array.isArray(tools) && tools.length
          ? provider.capabilities?.tools === "native"
            ? tools
            : null
          : null;
      // Стрим исключается при наличии tools: в стрим-ответе tool_calls
      // теряются (парсятся только content/reasoning дельты).
      const hasTools = Array.isArray(tools) && tools.length > 0;
      const canStream =
        !!stream &&
        typeof onDelta === "function" &&
        !!provider.capabilities?.streaming &&
        !thinking &&
        !hasTools;

      const reqStart = Date.now();
      let response;
      let streamingResult = null;

      if (canStream) {
        streamingResult = await tryProviderStream(
          provider,
          finalMessages,
          temperature,
          maxTokens,
          signal,
          onDelta,
          useTools,
        );
        response = streamingResult.res;

        // 400 на stream:true — эндпоинт не поддерживает stream. Повтор без stream.
        if (response.status === 400) {
          console.warn(
            `[AI] ${provider.name}: 400 при stream, повтор без stream`,
          );
          // Если стрим уже успел отдать дельты клиенту — сбрасываем его,
          // иначе retry-ответ доклеится к «мусору» на фронте.
          if (streamingResult.anyEmitted && onDelta) {
            try {
              onDelta({ reset: true });
            } catch {}
          }
          streamingResult = null;
          const retryReq = provider.buildRequest({
            messages: finalMessages,
            temperature,
            maxTokens,
            stream: false,
            tools: useTools,
          });
          response = await requestUrl(
            retryReq.endpoint,
            retryReq.headers,
            retryReq.body,
            AI_TIMEOUT_MS,
            signal,
          );
        }
      } else {
        const req = provider.buildRequest({
          messages: finalMessages,
          temperature,
          maxTokens,
          stream: false,
          tools: useTools,
        });
        response = await requestUrl(
          req.endpoint,
          req.headers,
          req.body,
          AI_TIMEOUT_MS,
          signal,
        );
      }

      const latency = Date.now() - reqStart;
      console.log(`[AI] ← ${provider.name}: HTTP ${response.status}`);

      // ═══ 413: адаптивная обрезка + 1 повтор (без стриминга) ═══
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

        const retryReq = provider.buildRequest({
          messages: finalMessages,
          temperature,
          maxTokens: options.max_tokens ?? provider.maxTokens ?? 8192,
          stream: false,
          tools: useTools,
        });

        response = await requestUrl(
          retryReq.endpoint,
          retryReq.headers,
          retryReq.body,
          AI_TIMEOUT_MS,
          signal,
        );

        if (response.status === 413) {
          badEndpoints.add(provider.endpoint);
          reportFailure({
            provider,
            operation,
            reqChars: beforeTrunc,
            latency,
            errors,
            errorMessage: "413: контекст слишком большой",
            status: "error",
            recordKind: "error",
            cooldownMs: 5_000,
            logExtra: { afterTruncateChars: afterTrunc },
          });
          continue;
        }
      }

      if (response.status === 400) {
        badEndpoints.add(provider.endpoint);
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: "HTTP 400 (некорректный запрос)",
          status: "error",
          recordKind: "error",
          cooldownMs: AI_BAD_REQUEST_COOLDOWN_MS,
        });
        continue;
      }

      if (response.status === 404) {
        badEndpoints.add(provider.endpoint);
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: "HTTP 404 (endpoint не найден)",
          status: "error",
          recordKind: "error",
          cooldownMs: AI_NOT_FOUND_COOLDOWN_MS,
        });
        continue;
      }

      if (response.status === 429 || response.status === 402) {
        // Уважем Retry-After: провайдер просит ждать дольше cooldownMs —
        // ждём максимум, иначе долбим в бан и продлеваем его.
        const retryAfterMs = parseRetryAfterMs(response.headers);
        const cooldownMs = Math.max(
          provider.cooldownMs || 60_000,
          retryAfterMs,
        );
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: `${response.status}: лимит${retryAfterMs ? ` (Retry-After ${Math.round(retryAfterMs / 1000)}с)` : ""}`,
          status: "cooldown",
          recordKind: "cooldown",
          cooldownMs,
        });
        continue;
      }

      if (response.status >= 500) {
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: `HTTP ${response.status}`,
          status: "error",
          recordKind: "error",
          cooldownMs: 15_000,
        });
        continue;
      }

      if (response.status !== 200) {
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: `HTTP ${response.status}`,
          status: "error",
          recordKind: "error",
        });
        continue;
      }

      // Разбор ответа: стрим (sawSSE) или JSON.
      let parsed;
      if (streamingResult && streamingResult.sawSSE) {
        parsed = {
          content: streamingResult.content,
          reasoning: streamingResult.reasoning,
          finishReason: streamingResult.finishReason,
          model: streamingResult.model,
          toolCalls: [],
        };
      } else {
        try {
          parsed = provider.parseResponse({
            status: response.status,
            text: response.text,
          });
        } catch (e) {
          const isJsonError = e instanceof SyntaxError;
          const errMsg = isJsonError
            ? "некорректный JSON"
            : String(e.message || "ошибка парсинга ответа");
          reportFailure({
            provider,
            operation,
            reqChars,
            latency,
            errors,
            errorMessage: errMsg,
            status: "error",
            recordKind: "error",
          });
          continue;
        }
      }

      const rawContent = parsed?.content || "";
      const nativeReasoning = parsed?.reasoning || "";
      const finishReason = parsed?.finishReason || "";
      const modelFromResp = parsed?.model || provider.model || "";
      const toolCalls = Array.isArray(parsed?.toolCalls)
        ? parsed.toolCalls
        : [];

      // Нативный tool-calling: если модель вернула tool_calls — это и
      // есть ответ (важнее content/reasoning; провайдеры шлют reasoning
      // вместе с tool_calls). Ранний возврат, иначе обычный путь
      // съест ответ с пустым content как «пустой».
      if (toolCalls.length) {
        providerCooldowns.delete(provider.id);
        recordSuccess(provider.id, latency);
        logAI({
          provider,
          model: modelFromResp,
          operation,
          status: "ok",
          latencyMs: latency,
          requestChars: reqChars,
          responseChars: rawContent.length,
          finishReason: finishReason || null,
        });
        return {
          content: rawContent,
          reasoning: nativeReasoning,
          toolCalls,
          provider: provider.id,
          providerName: provider.name,
          model: modelFromResp,
          finishReason,
        };
      }

      if (!rawContent && !nativeReasoning) {
        reportFailure({
          provider,
          operation,
          reqChars,
          latency,
          errors,
          errorMessage: "пустой ответ",
          status: "empty",
          recordKind: "empty",
        });
        continue;
      }

      const parsedThinking = extractThinking(rawContent);
      let content = parsedThinking.answer || rawContent;
      const reasoning = thinking
        ? nativeReasoning || parsedThinking.reasoning || ""
        : "";

      if (finishReason === "length") {
        console.warn(
          `[AI] ${provider.name}: ответ обрезан по max_tokens (finish_reason=length)`,
        );
        if (!isStructuredOperation) {
          content =
            content +
            "\n\n---\n⚠️ **[ответ обрезан по лимиту токенов]** " +
            "Модель не успела закончить. Попробуйте:\n" +
            "• Разбить задачу на части\n" +
            "• Уменьшить размер контекста\n" +
            "• Переключить провайдера в настройках";
        }
      }

      providerCooldowns.delete(provider.id);
      recordSuccess(provider.id, latency);
      logAI({
        provider,
        model: modelFromResp,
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
        toolCalls: [],
        provider: provider.id,
        providerName: provider.name,
        model: modelFromResp,
        finishReason,
      };
    } catch (e) {
      if (e.isAborted || (signal && signal.aborted)) {
        logAI({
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
        const hard = isNetworkHard(e);
        const cdMs = hard
          ? AI_NETWORK_HARD_COOLDOWN_MS
          : AI_NETWORK_SOFT_COOLDOWN_MS;
        errors.push(
          `${provider.name}: сеть недоступна (${e.code || e.message}) — cooldown ${Math.round(cdMs / 60000)} мин`,
        );
        setCooldown(provider.id, cdMs);
        recordFailure(provider.id, "network", e.message);
        logAI({
          provider,
          model: provider.model,
          operation,
          status: "network",
          requestChars: reqChars,
          errorMessage: `${e.code || "network"}: ${e.message}`,
        });
      } else if (e.message === "TIMEOUT") {
        errors.push(`${provider.name}: таймаут ${AI_TIMEOUT_MS / 1000}с`);
        recordFailure(
          provider.id,
          "timeout",
          `таймаут ${AI_TIMEOUT_MS / 1000}с`,
        );
        logAI({
          provider,
          model: provider.model,
          operation,
          status: "timeout",
          requestChars: reqChars,
          errorMessage: `таймаут ${AI_TIMEOUT_MS / 1000}с`,
        });
      } else if (e.message === "STREAM_TIMEOUT") {
        // Превышен жёсткий лимит суммарного времени стрима — стрим
        // оборван, управление уходит следующему провайдеру.
        errors.push(
          `${provider.name}: стрим превысил лимит ${Math.round(HARD_STREAM_LIMIT_MS / 60000)} мин`,
        );
        recordFailure(provider.id, "timeout", "превышен лимит стрима");
        logAI({
          provider,
          model: provider.model,
          operation,
          status: "timeout",
          requestChars: reqChars,
          errorMessage: "превышен жёсткий лимит стрима",
        });
      } else {
        errors.push(`${provider.name}: ${e.message}`);
        recordFailure(provider.id, "error", e.message);
        logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          requestChars: reqChars,
          errorMessage: e.message,
        });
      }
    } finally {
      // Обнуляем активного провайдера только если это последний
      // конкурентный вызов этого провайдера (см. releaseProvider).
      releaseProvider(provider.id);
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
  const files = Array.isArray(options.files) ? options.files : null;
  const {
    files: _dropFiles,
    messages: _dropMessages,
    ...cleanOptions
  } = options;

  const tryOnce = async () => {
    let userContent = "";

    // История диалога (если передана) — для regenerate/continuation.
    // Ограничиваем бюджет, чтобы не вытеснить код/файлы из запроса.
    const history = Array.isArray(options.messages)
      ? options.messages.filter(
          (m) => m && (m.role === "user" || m.role === "assistant"),
        )
      : [];
    if (history.length) {
      let hText = "";
      // Бюджет истории: 8 КБ. Прежние min(8000, SINGLE_FILE_CHARS/4)=2000
      // символа резали 20 сообщений в порошок — контекст regenerate/
      // continuation фактически терялся.
      const H_BUDGET = 8_000;
      for (let i = history.length - 1; i >= 0; i--) {
        const line = `${history[i].role === "user" ? "Пользователь" : "Ассистент"}: ${String(history[i].content || "")}`;
        if (hText.length + line.length > H_BUDGET) break;
        hText = line + "\n" + hText;
      }
      if (hText.trim()) {
        userContent += `Контекст диалога (для непрерывности):\n${hText.trim()}\n\n`;
      }
    }

    if (files && files.length) {
      const perFile = Math.max(
        2000,
        Math.floor(SINGLE_FILE_CHARS / Math.max(1, files.length)),
      );
      // Конкатенация, а не присваивание: история диалога сохраняется,
      // запрос и файлы добавляются поверх неё.
      userContent += `Запрос: ${prompt}\n\n`;
      files.forEach((f, i) => {
        let c = String(f.content || "");
        if (c.length > perFile) {
          c = c.slice(0, perFile) + "\n// ... (файл обрезан)";
        }
        const label = f.path || "?";
        userContent += `### Файл ${i + 1}/${files.length}: ${label}\n\`\`\`\n${c}\n\`\`\`\n\n`;
      });
    } else {
      let payloadCode = code || "";
      if (payloadCode.length > SINGLE_FILE_CHARS)
        payloadCode =
          payloadCode.slice(0, SINGLE_FILE_CHARS) + "\n// ... (файл обрезан)";
      // Конкатенация: история диалога не затирается.
      if (filePath) userContent += `Файл: ${filePath}\n`;
      userContent += `Запрос: ${prompt}`;
      if (payloadCode && payloadCode.trim())
        userContent += `\n\nКод:\n\`\`\`\n${payloadCode}\n\`\`\``;
    }

    return callAI(SYSTEM_PROMPT, userContent, signal, preferredProvider, {
      ...cleanOptions,
      operation: "ask",
    });
  };
  return await tryOnce();
}

export async function summarizeChat(
  messages,
  preferredProvider = null,
  options = {},
) {
  if (!Array.isArray(messages) || !messages.length) return "";
  // Обрезаем историю ДО отправки: иначе длинный диалог ловит 413 уже
  // после первого запроса (emergencyTruncate срабатывает постфактум).
  const limited = truncateByChars(
    messages.filter((m) => m.role === "user" || m.role === "assistant"),
    MAX_TOTAL_CONTEXT_CHARS,
  );
  const history = limited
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
