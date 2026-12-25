// sources/ai-models/kilo-auto.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "kilo-auto",
  name: "Kilo Auto",
  priority: 100,
  cooldownMs: 300_000,
  endpoint: "https://api.kilo.ai/api/gateway/chat/completions",
  auth: "Bearer anonymous",
  model: "kilo-auto/free",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
