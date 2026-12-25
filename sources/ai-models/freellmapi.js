// sources/ai-models/freellmapi.js
// Шлюз к внешним OpenAI-совместимым провайдерам.
// Настраивается пользователем: Base URL, API Key, модель за шлюзом.

import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "freellmapi",
  name: "FreeLLMAPI",
  icon: '<i class="ti ti-transfer"></i>',
  description: "шлюз к внешним провайдерам",
  priority: 0,
  cooldownMs: 30_000,
  endpoint: "",
  auth: null,
  model: "openrouter/free",
  // Шлюз: baseUrl + apiKey вводит пользователь → в UI помечаем «нужен ключ».
  pricing: "custom",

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
        type: "select",
        label: "Модель за шлюзом",
        required: false,
        placeholder: "openrouter/free",
        hint: "Выберите из списка, «+» — добавить свою, ⟳ — запросить список с сервера. Если пусто — openrouter/free",
        options: [
          "openrouter/free",
        ],
        allowCustom: true,
        fetchModels: true,
      },
    ],
  },

  applyConfig(cfg) {
    const base = String(cfg?.baseUrl || "").replace(/\/+$/, "");
    const apiKey = String(cfg?.apiKey || "").trim();
    if (!base || !apiKey) return null;
    // Если пользователь вставил уже полный Chat Completions URL — не дублируем суффикс
    const endpoint = /\/chat\/completions\/?$/i.test(base)
      ? base
      : /\/v1$/i.test(base)
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
    return {
      endpoint,
      auth: `Bearer ${apiKey}`,
      model: String(cfg?.model || "").trim() || this.model || "openrouter/free",
    };
  },
});
