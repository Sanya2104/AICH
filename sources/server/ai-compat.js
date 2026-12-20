// sources/server/ai-compat.js
// Общий OpenAI-совместимый адаптер (Chat Completions API).
// Используется моделями из sources/ai-models/*, если их провайдер
// говорит на этом диалекте. Вся оркестрация HTTP-запроса (таймауты,
// fallback, cooldown, health, 413-retry) — в ai.js / ai-providers.js.

export function buildOpenAIRequest({
  endpoint,
  auth,
  model,
  messages,
  temperature,
  maxTokens,
}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers["Authorization"] = auth;
  const body = JSON.stringify({
    model,
    messages,
    temperature,
    max_tokens: maxTokens ?? 8192,
  });
  return { endpoint, headers, body };
}

export function parseOpenAIResponse(data) {
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  const rawContent = msg?.content || "";
  const nativeReasoning =
    msg?.reasoning_content ||
    msg?.reasoning ||
    (Array.isArray(msg?.reasoning_details) && msg.reasoning_details[0]?.text) ||
    "";
  const finishReason = choice?.finish_reason || "";
  return {
    content: rawContent,
    reasoning: nativeReasoning,
    finishReason,
    model: data?.model || "",
  };
}
