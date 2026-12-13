// sources/server/ai.js
// AI-провайдеры, fallback, обёртки над чатом.

import https from "node:https";
import http from "node:http";
import {
  AI_PROVIDERS,
  AI_TIMEOUT_MS,
  THINKING_INSTRUCTION,
  SYSTEM_PROMPT,
  SINGLE_FILE_CHARS,
  AI_EMERGENCY_KEEP_MSGS,
} from "./config.js";

export const providerCooldowns = new Map();

export let activeProviderId = null;

export function isProviderAvailable(id) {
  const u = providerCooldowns.get(id);
  return !u || Date.now() > u;
}

export function setCooldown(id, ms) {
  providerCooldowns.set(id, Date.now() + ms);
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

function emergencyTruncate(messages, keepMsgs = AI_EMERGENCY_KEEP_MSGS) {
  if (messages.length <= keepMsgs + 1) return messages;
  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");
  const tail = nonSystem.slice(-keepMsgs);
  return systemMsg ? [systemMsg, ...tail] : tail;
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

// Формирует список провайдеров, подставляя пользовательский конфиг FreeLLMAPI.
function buildProviderList(options) {
  const list = AI_PROVIDERS.slice();
  const free = options.freeLlmApi;
  if (free && free.baseUrl && free.apiKey) {
    const base = String(free.baseUrl).replace(/\/+$/, "");
    // Если baseUrl уже оканчивается на /v1 — не дублируем
    const endpoint = /\/v1$/i.test(base)
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;
    for (const p of list) {
      if (p.id === "freellmapi") {
        p.endpoint = endpoint;
        p.auth = `Bearer ${free.apiKey}`;
        p.model = free.model || "auto";
      }
    }
  }
  return list.filter((p) => {
    // Пропускаем FreeLLMAPI, если он не настроен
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
  const { thinking = false, disabledProviders = [] } = options;
  const disabledSet = new Set(
    Array.isArray(disabledProviders) ? disabledProviders : [],
  );

  // ★ Формируем список с учётом пользовательского FreeLLMAPI
  const providers = buildProviderList(options);

  const activeProviders = providers.filter((p) => !disabledSet.has(p.id));
  if (!activeProviders.length) {
    throw new Error(
      "Все AI-модели отключены в настройках. Включите хотя бы одну модель в разделе Настройки → ИИ.",
    );
  }

  let finalMessages = thinking ? applyThinkingPrompt(messages) : messages;

  const ordered = [...activeProviders].sort((a, b) => {
    if (preferredProviderId) {
      if (a.id === preferredProviderId) return -1;
      if (b.id === preferredProviderId) return 1;
    }
    return a.priority - b.priority;
  });

  const errors = [];
  const startTime = Date.now();
  const GLOBAL_FALLBACK_TIMEOUT = 90_000;

  for (const provider of ordered) {
    if (Date.now() - startTime > GLOBAL_FALLBACK_TIMEOUT) {
      errors.push("Превышен общий таймаут fallback-цепочки (1.5 минуты)");
      break;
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
      let response = await requestUrl(
        provider.endpoint,
        headers,
        body,
        AI_TIMEOUT_MS,
        signal,
      );
      console.log(`[AI] ← ${provider.name}: HTTP ${response.status}`);

      if (response.status === 413) {
        console.warn(`[AI] ${provider.name}: 413, аварийная обрезка истории…`);
        finalMessages = emergencyTruncate(
          finalMessages,
          AI_EMERGENCY_KEEP_MSGS,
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
      }

      if (response.status === 413) {
        setCooldown(provider.id, 5_000);
        errors.push(
          `${provider.name}: 413 (контекст слишком большой даже после обрезки)`,
        );
        continue;
      }
      if (response.status === 429 || response.status === 402) {
        setCooldown(provider.id, provider.cooldownMs);
        errors.push(`${provider.name}: ${response.status} лимит`);
        continue;
      }
      if (response.status >= 500) {
        setCooldown(provider.id, 15_000);
        errors.push(`${provider.name}: HTTP ${response.status}`);
        continue;
      }
      if (response.status !== 200) {
        errors.push(`${provider.name}: HTTP ${response.status}`);
        continue;
      }

      let data;
      try {
        data = JSON.parse(response.text);
      } catch {
        errors.push(`${provider.name}: некорректный JSON`);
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
        const err = new Error("Отменено пользователем");
        err.isCancelled = true;
        throw err;
      }
      if (e.message === "TIMEOUT") {
        errors.push(`${provider.name}: таймаут ${AI_TIMEOUT_MS / 1000}с`);
      } else {
        errors.push(`${provider.name}: ${e.message}`);
      }
    } finally {
      activeProviderId = null;
    }
  }

  throw new Error(
    "Все AI-провайдеры недоступны или превышен таймаут. Попробуйте позже.\n" +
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
    return callAI(
      SYSTEM_PROMPT,
      userContent,
      signal,
      preferredProvider,
      options,
    );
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
    { max_tokens: 2048, ...options },
  );
  return r.content;
}
