// sources/ai-models/freellmapi.js
// Шлюз к внешним OpenAI-совместимым провайдерам (Groq, Cerebras,
// Mistral, OpenRouter и др.). Пользователь сам задаёт Base URL,
// API Key и модель за шлюзом.

import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "freellmapi",
  name: "FreeLLMAPI",
  icon: "🔀",
  description: "шлюз к внешним провайдерам",
  priority: 0,
  cooldownMs: 30_000,
  endpoint: "",
  auth: null,
  model: "openrouter/free",

  configurable: {
    key: "freellmapi",
    fields: [
      {
        name: "baseUrl",
        type: "text",
        label: "Base URL",
        required: true,
        placeholder: "http://localhost:3001/v1",
        hint: "Например: http://localhost:3001/v1",
      },
      {
        name: "apiKey",
        type: "password",
        label: "API Key",
        required: true,
        placeholder: "freellmapi-...",
        hint: "Единый ключ из панели FreeLLMAPI",
      },
      {
        name: "model",
        type: "text",
        label: "Модель за шлюзом",
        required: false,
        placeholder: "openrouter/free",
        hint: "Если пусто — openrouter/free",
      },
    ],
  },

  applyConfig(cfg) {
    const base = String(cfg?.baseUrl || "").replace(/\/+$/, "");
    const apiKey = String(cfg?.apiKey || "").trim();
    if (!base || !apiKey) return null;
    const endpoint = /\/v1$/i.test(base)
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;
    return {
      endpoint,
      auth: `Bearer ${apiKey}`,
      model: String(cfg?.model || "").trim() || this.model || "openrouter/free",
    };
  },

  buildRequest({ messages, temperature, maxTokens }) {
    return buildOpenAIRequest({
      endpoint: this.endpoint,
      auth: this.auth,
      model: this.model,
      messages,
      temperature,
      maxTokens,
    });
  },

  parseResponse({ status, text }) {
    const data = JSON.parse(text);
    return parseOpenAIResponse(data);
  },
};
