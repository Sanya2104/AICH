// sources/ai-models/airforce-gpt4o-mini.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "airforce-gpt4o-mini",
  name: "Airforce GPT-4o-mini",
  priority: 5,
  cooldownMs: 30_000,
  endpoint: "https://api.airforce/v1/chat/completions",
  auth: null,
  model: "gpt-4o-mini",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
