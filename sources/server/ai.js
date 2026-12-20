// sources/server/ai.js
// Основной fallback-цикл по провайдерам + обёртки askAI / summarizeChat.
// Провайдеры, health/cooldowns/логи, HTTP и ping — в ai-providers.js.
// Модели (реестр, buildRequest / parseResponse) — в sources/ai-models/.

import {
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
  buildProviderList,
  getProviderStatusList,
  pingAllProviders,
  getAILogs,
  clearAILogs,
} from "./ai-providers.js";

// Реэкспорт для IPC-роутера.
export { getProviderStatusList, pingAllProviders, getAILogs, clearAILogs };

// ═══════════════════════════════════════════════════════════════════
// Операции с детерминированным ответом: temperature=0 + не дописывать
// хвост при finish_reason=length (битый JSON + русский текст — хуже,
// чем просто битый JSON: extractAction может вытащить «кусок» из
// обрезанного, а может и нет).
// ═══════════════════════════════════════════════════════════════════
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
  const GLOBAL_FALLBACK_TIMEOUT = 120_000;

  // Температура по operation: 0 для структурных операций (agent-step,
  // ask, analyze, summarize) — слабые модели перестают «творить» и
  // выдают предсказуемый формат. 0.2 для обычного чата.
  const defaultTemperature = ZERO_TEMP_OPERATIONS.has(operation) ? 0 : 0.2;
  const temperature = options.temperature ?? defaultTemperature;

  // Для структурных операций не дописываем хвост «⚠️ ответ обрезан»
  // при finish_reason=length — иначе битый JSON + русский текст,
  // что хуже для extractAction/validateActionShape.
  const isStructuredOperation = ZERO_TEMP_OPERATIONS.has(operation);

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
      aiState.activeProviderId = provider.id;

      const req = provider.buildRequest({
        messages: finalMessages,
        temperature,
        maxTokens: options.max_tokens ?? 8192,
      });

      console.log(`[AI] → ${provider.name} (temp=${temperature})`);
      const reqStart = Date.now();
      let response = await requestUrl(
        req.endpoint,
        req.headers,
        req.body,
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

        const retryReq = provider.buildRequest({
          messages: finalMessages,
          temperature,
          maxTokens: options.max_tokens ?? 4096,
        });

        response = await requestUrl(
          retryReq.endpoint,
          retryReq.headers,
          retryReq.body,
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
          recordFailure(
            provider.id,
            "error",
            "413: контекст слишком большой",
            latency,
          );
          logAI({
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

      if (response.status === 400) {
        setCooldown(provider.id, AI_BAD_REQUEST_COOLDOWN_MS);
        badEndpoints.add(provider.endpoint);
        errors.push(`${provider.name}: HTTP 400 (некорректный запрос)`);
        recordFailure(
          provider.id,
          "error",
          "HTTP 400 (некорректный запрос)",
          latency,
        );
        logAI({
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

      if (response.status === 404) {
        setCooldown(provider.id, AI_NOT_FOUND_COOLDOWN_MS);
        badEndpoints.add(provider.endpoint);
        errors.push(`${provider.name}: HTTP 404 (endpoint не найден)`);
        recordFailure(
          provider.id,
          "error",
          "HTTP 404 (endpoint не найден)",
          latency,
        );
        logAI({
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

      if (response.status === 429 || response.status === 402) {
        setCooldown(provider.id, provider.cooldownMs);
        errors.push(`${provider.name}: ${response.status} лимит`);
        recordCooldown(provider.id, `${response.status}: лимит`, latency);
        logAI({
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

      if (response.status >= 500) {
        setCooldown(provider.id, 15_000);
        errors.push(`${provider.name}: HTTP ${response.status}`);
        recordFailure(provider.id, "error", `HTTP ${response.status}`, latency);
        logAI({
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
        recordFailure(provider.id, "error", `HTTP ${response.status}`, latency);
        logAI({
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

      // Разбор ответа — на стороне модели (parseResponse).
      // JSON.parse живёт внутри parseResponse: SyntaxError → «некорректный JSON».
      let parsed;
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
        errors.push(`${provider.name}: ${errMsg}`);
        recordFailure(provider.id, "error", errMsg, latency);
        logAI({
          provider,
          model: provider.model,
          operation,
          status: "error",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: errMsg,
        });
        continue;
      }

      const rawContent = parsed?.content || "";
      const nativeReasoning = parsed?.reasoning || "";
      const finishReason = parsed?.finishReason || "";
      const modelFromResp = parsed?.model || provider.model || "";

      if (!rawContent && !nativeReasoning) {
        errors.push(`${provider.name}: пустой ответ`);
        recordFailure(provider.id, "empty", "пустой ответ", latency);
        logAI({
          provider,
          model: modelFromResp,
          operation,
          status: "empty",
          latencyMs: latency,
          requestChars: reqChars,
          errorMessage: "пустой ответ",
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
          // Для обычного чата — дописываем подсказку пользователю.
          content =
            content +
            "\n\n---\n⚠️ **[ответ обрезан по лимиту токенов]** " +
            "Модель не успела закончить. Попробуйте:\n" +
            "• Разбить задачу на части\n" +
            "• Уменьшить размер контекста\n" +
            "• Переключить провайдера в настройках";
        }
        // Для структурных операций (agent-step, ask, analyze, summarize):
        // НЕ трогаем content — иначе битый JSON + русский текст.
        // Пусть agent-run.js / send.js сами ловят «invalid JSON» /
        // «неполный ответ» и делают nudge / retry.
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
        setCooldown(provider.id, cdMs);
        errors.push(
          `${provider.name}: сеть недоступна (${e.code || e.message}) — cooldown ${Math.round(cdMs / 60000)} мин`,
        );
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
      aiState.activeProviderId = null;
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
