// sources/ai-models/ch-at.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "ch-at",
  name: "ch.at",
  priority: 13,
  cooldownMs: 60_000,
  endpoint: "https://ch.at/v1/chat/completions",
  auth: null,
  model: "default",
});
