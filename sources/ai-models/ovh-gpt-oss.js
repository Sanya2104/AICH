// sources/ai-models/ovh-gpt-oss.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "ovh-gpt-oss",
  name: "OVHcloud gpt-oss-120b",
  priority: 6,
  cooldownMs: 30_000,
  endpoint: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
  auth: null,
  model: "gpt-4o-mini",

  // Публичный эндпоинт: работает без API-ключа (пометка в UI).
  pricing: "free",
  requiresKey: false,
});
