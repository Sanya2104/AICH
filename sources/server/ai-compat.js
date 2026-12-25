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
  stream = false,
  tools = null,
}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers["Authorization"] = auth;
  if (stream) headers["Accept"] = "text/event-stream";
  const body = JSON.stringify({
    model,
    messages,
    temperature,
    max_tokens: maxTokens ?? 8192,
    ...(stream ? { stream: true } : {}),
    // Нативный tool-calling (OpenAI Chat Completions): если провайдер
    // поддерживает tools (capabilities.tools === "native") и операции
    // переданы схемы — добавляем их в запрос.
    ...(Array.isArray(tools) && tools.length ? { tools } : {}),
  });
  return { endpoint, headers, body };
}

export function parseOpenAIResponse(data) {
  // Некоторые провайдеры отвечают 200/500 телом {"error":{...}} вместо
  // choices. Бросаем с их сообщением — иначе JSON парсится «успешно» и
  // запрос считается пустым ответом без внятной диагностики.
  if (data?.error) {
    const e = data.error;
    const msg =
      typeof e === "string" ? e : String(e?.message || e?.code || "unknown");
    throw new Error(`провайдер вернул ошибку: ${msg}`);
  }
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  const rawContent = msg?.content || "";
  const nativeReasoning =
    msg?.reasoning_content ||
    msg?.reasoning ||
    (Array.isArray(msg?.reasoning_details) && msg.reasoning_details[0]?.text) ||
    "";
  const finishReason = choice?.finish_reason || "";
  // Нативные tool-вызовы (finish_reason = "tool_calls").
  const toolCalls = Array.isArray(msg?.tool_calls)
    ? msg.tool_calls.map((tc) => ({
        id: tc?.id || "",
        name: tc?.function?.name || "",
        args: String(tc?.function?.arguments || "{}"),
      }))
    : [];
  return {
    content: rawContent,
    reasoning: nativeReasoning,
    finishReason,
    model: data?.model || "",
    toolCalls,
  };
}

// Парсер одного SSE-объекта OpenAI-стрима.
// Возвращает { contentDelta, reasoningDelta, finishReason, model }
// либо null (ping, chunk без choices).
export function parseOpenAIStreamChunk(obj) {
  if (!obj || typeof obj !== "object") return null;
  // Ошибка внутри стрима: {"error":{"message":"Model request failed",...}}.
  // Раньше такой чанк молча отбрасывался → «пустой ответ» вместо кулдауна.
  if (obj.error) {
    const e = obj.error;
    const msg =
      typeof e === "string" ? e : String(e?.message || e?.type || "unknown");
    return { streamError: msg };
  }
  const choice = obj.choices?.[0];
  if (!choice) return obj.model ? { model: obj.model } : null;
  const delta = choice.delta || {};
  const contentDelta = typeof delta.content === "string" ? delta.content : "";
  const reasoningDelta =
    typeof delta.reasoning_content === "string"
      ? delta.reasoning_content
      : typeof delta.reasoning === "string"
        ? delta.reasoning
        : "";
  const finishReason = choice.finish_reason || "";
  const model = obj.model || "";
  return { contentDelta, reasoningDelta, finishReason, model };
}

// Фабрика OpenAI-совместимых моделей.
// spec: { id, name, icon?, description?, priority, cooldownMs, endpoint,
//         auth, model, maxTokens?, temperature?, capabilities?,
//         configurable?, applyConfig?, requiresKey?, pricing? }
// По умолчанию capabilities.streaming = true — все OpenAI-совместимые
// эндпоинты пробуем стримить. Если конкретная модель не умеет —
// capabilities: { streaming: false } (или 400 на stream → retry без stream).
//
// pricing — тарификация/доступ для UI:
//   "free"   — работает без ключа (публичный эндпоинт);
//   "key"    — нужен API-ключ провайдера;
//   "custom" — baseUrl/key вводит пользователь (шлюз).
// Если pricing не задан — выводится из наличия auth (auth → "key", иначе "free").
// requiresKey — boolean; если не задан, выводится из pricing (free → false).
export const PRICING_VALUES = ["free", "key", "custom"];

export function defineOpenAIModel(spec) {
  const base = {
    priority: 1000,
    cooldownMs: 30_000,
    auth: null,
    ...spec,
  };
  // ВАЖНО: после spread — capabilities всегда мержится с дефолтом
  // streaming:true (иначе spec.capabilities затрёт дефолт целиком).
  base.capabilities = { streaming: true, ...(spec.capabilities || {}) };
  // Метаданные для UI: где нужен ключ, а где всё бесплатно.
  const declared = String(spec.pricing || "").toLowerCase();
  base.pricing = PRICING_VALUES.includes(declared)
    ? declared
    : base.auth
      ? "key"
      : "free";
  base.requiresKey =
    typeof spec.requiresKey === "boolean"
      ? spec.requiresKey
      : base.pricing !== "free";
  if (!base.buildRequest) {
    base.buildRequest = function ({
      messages,
      temperature,
      maxTokens,
      stream = false,
      tools = null,
    }) {
      return buildOpenAIRequest({
        endpoint: this.endpoint,
        auth: this.auth,
        model: this.model,
        messages,
        temperature,
        maxTokens: maxTokens ?? this.maxTokens ?? 8192,
        stream,
        tools,
      });
    };
  }
  if (!base.parseResponse) {
    base.parseResponse = function ({ status, text }) {
      const data = JSON.parse(text);
      return parseOpenAIResponse(data);
    };
  }
  if (!base.parseStreamChunk) {
    base.parseStreamChunk = function (obj) {
      return parseOpenAIStreamChunk(obj);
    };
  }
  return base;
}
