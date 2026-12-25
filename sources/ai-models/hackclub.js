// sources/ai-models/hackclub.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "hackclub",
  name: "Hack Club AI",
  // Публичный эндпоинт Hack Club — работает без API-ключа.
  pricing: "free",
  priority: 10,
  cooldownMs: 30_000,
  endpoint: "https://ai.hackclub.com/chat/completions",
  auth: null,
  model: "qwen/qwen3-32b",
});
