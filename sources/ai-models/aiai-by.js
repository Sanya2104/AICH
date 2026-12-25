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
  // Шлюз: baseUrl + API-ключ вводит пользователь → не «free».
  pricing: "custom",
  // Нативный tool-calling: AIAI.BY — OpenAI-совместимый шлюз, модели
  // gpt-класса поддерживают tools в Chat Completions. Если модель в
  // настройках не support'ит tools — сработает автоматический fallback
  // на JSON-текст (ai.js: «пустой ответ» → cooldown → следующая модель).
  capabilities: { tools: "native" },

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
        type: "select",
        label: "Модель",
        required: false,
        placeholder: "qwen4-35b-a3b",
        hint: "Выберите из списка, «+» — добавить свою, ⟳ — запросить список с сервера",
        // Пресеты для выпадающего списка. Свой список с сервера
        // подмешивается кнопкой ⟳ (IPC ai-list-models) в customModels.
        options: [
          "qwen4-35b-a3b",
          "deepseek-v4",
          "deepseek-v4-pro",
          "gpt-6-luna",
          "claude-sonnet-5.5",
        ],
        allowCustom: true,
        fetchModels: true,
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
    // Если пользователь вставил уже полный Chat Completions URL — не дублируем суффикс
    const endpoint = /\/chat\/completions\/?$/i.test(base)
      ? base
      : /\/v1$/i.test(base)
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
    return {
      endpoint,
      auth: `Bearer ${apiKey}`,
      model: String(cfg?.model || "").trim() || this.model || "gpt-6-luna",
    };
  },
});
