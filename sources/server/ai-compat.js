// sources/server/ai-compat.js
// Общий OpenAI-совместимый адаптер (Chat Completions API) + фабрика
// defineOpenAIModel для типовых провайдеров.
// Вся оркестрация HTTP-запроса (таймауты, fallback, cooldown, health,
// 413-retry) — в ai.js / ai-providers.js.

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

// Фабрика OpenAI-совместимых моделей.
// spec: { id, name, icon?, description?, priority, cooldownMs, endpoint,
//         auth, model, maxTokens?, temperature?, configurable?, applyConfig? }
// Возвращает объект с buildRequest / parseResponse. Их можно
// переопределить через spec (для не-OpenAI диалектов).
export function defineOpenAIModel(spec) {
  const base = {
    priority: 1000,
    cooldownMs: 30_000,
    auth: null,
    ...spec,
  };
  if (!base.buildRequest) {
    base.buildRequest = function ({ messages, temperature, maxTokens }) {
      return buildOpenAIRequest({
        endpoint: this.endpoint,
        auth: this.auth,
        model: this.model,
        messages,
        temperature,
        maxTokens: maxTokens ?? this.maxTokens ?? 8192,
      });
    };
  }
  if (!base.parseResponse) {
    base.parseResponse = function ({ status, text }) {
      const data = JSON.parse(text);
      return parseOpenAIResponse(data);
    };
  }
  return base;
}
