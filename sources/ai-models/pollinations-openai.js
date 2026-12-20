// sources/ai-models/pollinations-openai.js
import { defineOpenAIModel } from "../server/ai-compat.js";

export default defineOpenAIModel({
  id: "pollinations-openai",
  name: "Pollinations",
  priority: 2,
  cooldownMs: 20_000,
  endpoint: "https://text.pollinations.ai/openai",
  auth: null,
  model: "openai",
});
