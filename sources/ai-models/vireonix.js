// sources/ai-models/vireonix.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "vireonix",
  name: "Vireonix",
  priority: 12,
  cooldownMs: 60_000,
  endpoint: "https://vireonix.ai/v1/chat/completions",
  auth: null,
  model: "default",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
