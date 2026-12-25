// sources/ai-models/pollinations-mistral.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "pollinations-mistral",
  name: "Pollinations Mistral",
  priority: 3,
  cooldownMs: 20_000,
  endpoint: "https://text.pollinations.ai/openai",
  auth: null,
  model: "mistral",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
