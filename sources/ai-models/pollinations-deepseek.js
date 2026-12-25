// sources/ai-models/pollinations-deepseek.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "pollinations-deepseek",
  name: "Pollinations DeepSeek",
  priority: 4,
  cooldownMs: 20_000,
  endpoint: "https://text.pollinations.ai/openai",
  auth: null,
  model: "deepseek",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
