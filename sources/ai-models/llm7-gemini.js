// sources/ai-models/llm7-gemini.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "llm7-gemini",
  name: "LLM7 Gemini Flash",
  priority: 9,
  cooldownMs: 30_000,
  endpoint: "https://api.llm7.io/v1/chat/completions",
  auth: "Bearer unused",
  model: "gemini-2.0-flash",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
