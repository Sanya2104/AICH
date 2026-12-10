// sources/server/ai.js
// AI-провайдеры, fallback, обёртки над чатом. Никакой ФС, никакого IPC.

import {
  AI_PROVIDERS,
  AI_TIMEOUT_MS,
  THINKING_INSTRUCTION,
  SYSTEM_PROMPT,
  SINGLE_FILE_CHARS,
} from "./config.js";

export const providerCooldowns = new Map();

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

export async function callAIWithFallback(
  messages,
  preferredProviderId = null,
  signal = null,
  options = {},
) {
  const { thinking = false } = options;
  const finalMessages = thinking ? applyThinkingPrompt(messages) : messages;
  const ordered = [...AI_PROVIDERS].sort((a, b) => {
    if (preferredProviderId) {
      if (a.id === preferredProviderId) return -1;
      if (b.id === preferredProviderId) return 1;
    }
    return a.priority - b.priority;
  });
  const errors = [];
  for (const provider of ordered) {
    if (!isProviderAvailable(provider.id)) {
      errors.push(`${provider.name}: в кулдауне`);
      continue;
    }
    if (signal && signal.aborted) {
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      throw err;
    }
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(
      () => timeoutController.abort(),
      AI_TIMEOUT_MS,
    );
    const combinedSignal = signal
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;
    try {
      const headers = { "Content-Type": "application/json" };
      if (provider.auth) headers["Authorization"] = provider.auth;
      const response = await fetch(provider.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: provider.model,
          messages: finalMessages,
          // ФИКС: температура 0.2 для снижения галлюцинаций
          temperature: options.temperature ?? 0.2,
        }),
        signal: combinedSignal,
      });
      clearTimeout(timeoutId);
      if (response.status === 413) {
        errors.push(`${provider.name}: 413`);
        continue;
      }
      if (response.status === 429 || response.status === 402) {
        setCooldown(provider.id, provider.cooldownMs);
        errors.push(`${provider.name}: ${response.status} лимит`);
        continue;
      }
      if (!response.ok) {
        errors.push(`${provider.name}: HTTP ${response.status}`);
        continue;
      }
      const raw = await response.text();
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        errors.push(`${provider.name}: некорректный JSON`);
        continue;
      }
      const msg = data?.choices?.[0]?.message;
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
      const content = parsed.answer || rawContent;
      const reasoning = thinking
        ? nativeReasoning || parsed.reasoning || ""
        : "";
      providerCooldowns.delete(provider.id);
      return { content, reasoning, provider: provider.id };
    } catch (e) {
      clearTimeout(timeoutId);
      if (e.name === "AbortError") {
        if (signal && signal.aborted) {
          const err = new Error("Отменено пользователем");
          err.isCancelled = true;
          throw err;
        }
        errors.push(`${provider.name}: таймаут ${AI_TIMEOUT_MS / 1000}с`);
        continue;
      }
      errors.push(`${provider.name}: ${e.message}`);
    }
  }
  throw new Error(
    "Все AI-провайдеры недоступны. Попробуйте позже.\n" + errors.join("\n"),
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

export async function summarizeChat(messages, preferredProvider = null) {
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
  );
  return r.content;
}
