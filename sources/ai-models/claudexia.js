// sources/ai-models/claudexia.js
// Шлюз Claudexia — OpenAI-совместимый endpoint для Claude, GPT и других моделей.
// Настраивается пользователем: Base URL (по умолчанию https://api.claudexia.tech/v1),
// API Key (sk_cdx_...), модель (например, claude-sonnet-5, gpt-6-luna).

import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "claudexia",
  name: "Claudexia",
  icon: '<i class="ti ti-sparkles"></i>',
  description: "шлюз к Claude, GPT и другим моделям",
  // Шлюз: baseUrl + apiKey вводит пользователь → в UI помечаем «нужен ключ».
  pricing: "custom",
  requiresKey: true,
  priority: 0,
  cooldownMs: 30_000,
  endpoint: "",
  auth: null,
  model: "claude-sonnet-5",

  configurable: {
    key: "claudexia",
    fields: [
      {
        name: "baseUrl",
        type: "text",
        label: "Base URL",
        required: false,
        placeholder: "https://api.claudexia.tech/v1",
        hint: "По умолчанию https://api.claudexia.tech/v1",
      },
      {
        name: "apiKey",
        type: "password",
        label: "API Key",
        required: true,
        placeholder: "sk_cdx_...",
        hint: "Ключ из личного кабинета Claudexia",
      },
      {
        name: "model",
        type: "select",
        label: "Модель",
        required: false,
        placeholder: "claude-sonnet-5",
        hint: "Выберите из списка, «+» — добавить свою, ⟳ — запросить список с сервера",
        options: [
          "claude-sonnet-5",
          "claude-opus-5-5",
          "gpt-6-luna",
        ],
        allowCustom: true,
        fetchModels: true,
      },
    ],
  },

  applyConfig(cfg) {
    const base = String(
      cfg?.baseUrl || "https://api.claudexia.tech/v1",
    ).replace(/\/+$/, "");
    const apiKey = String(cfg?.apiKey || "").trim();
    if (!apiKey) return null;
    // Если пользователь вставил уже полный Chat Completions URL — не дублируем суффикс
    const endpoint = /\/chat\/completions\/?$/i.test(base)
      ? base
      : /\/v1$/i.test(base)
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
    return {
      endpoint,
      auth: `Bearer ${apiKey}`,
      model: String(cfg?.model || "").trim() || this.model || "claude-sonnet-5",
    };
  },
});
