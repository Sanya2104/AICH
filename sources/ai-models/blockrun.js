// sources/ai-models/blockrun.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "blockrun",
  name: "BlockRun",
  priority: 11,
  cooldownMs: 60_000,
  endpoint: "https://blockrun.ai/api/v1/chat/completions",
  auth: null,
  model: "gpt-4o-mini",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
