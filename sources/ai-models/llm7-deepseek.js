// sources/ai-models/llm7-deepseek.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "llm7-deepseek",
  name: "LLM7 DeepSeek R1",
  priority: 8,
  cooldownMs: 30_000,
  endpoint: "https://api.llm7.io/v1/chat/completions",
  auth: "Bearer unused",
  model: "deepseek-r1",
});
