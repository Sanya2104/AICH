// sources/ai-models/aiai-by.js
// Шлюз AIAI.BY — белорусский OpenAI-совместимый агрегатор (500+ моделей).
// Base URL: https://api.aiai.by/v1, авторизация: Bearer sk-...
// Модель задаётся в настройках (по умолчанию gpt-6-luna).

import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "aiai",
  name: "AIAI.BY",
  icon: '<i class="ti ti-world"></i>',
  description: "белорусский шлюз к 500+ моделям",
  priority: 0,
  cooldownMs: 30_000,
  endpoint: "",
  auth: null,
  model: "gpt-6-luna",

  configurable: {
    key: "aiai",
    fields: [
      {
        name: "baseUrl",
        type: "text",
        label: "Base URL",
        required: false,
        placeholder: "https://api.aiai.by/v1",
        hint: "По умолчанию https://api.aiai.by/v1",
      },
      {
        name: "apiKey",
        type: "password",
        label: "API Key",
        required: true,
        placeholder: "sk-...",
        hint: "Ключ из консоли aiai.by (раздел «API-ключи»)",
      },
      {
        name: "model",
        type: "text",
        label: "Модель",
        required: false,
        placeholder: "gpt-6-luna",
        hint: "ID модели: gpt-6-luna, claude-sonnet-5.5, deepseek-v4-pro и др.",
      },
    ],
  },

  applyConfig(cfg) {
    const base = String(cfg?.baseUrl || "https://api.aiai.by/v1").replace(
      /\/+$/,
      "",
    );
    const apiKey = String(cfg?.apiKey || "").trim();
    if (!apiKey) return null;
    const endpoint = /\/v1$/i.test(base)
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;
    return {
      endpoint,
      auth: `Bearer ${apiKey}`,
      model: String(cfg?.model || "").trim() || this.model || "gpt-6-luna",
    };
  },
});
