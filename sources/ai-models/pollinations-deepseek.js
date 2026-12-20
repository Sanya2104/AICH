// sources/ai-models/pollinations-deepseek.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "pollinations-deepseek",
  name: "Pollinations DeepSeek",
  priority: 4,
  cooldownMs: 20_000,
  endpoint: "https://text.pollinations.ai/openai",
  auth: null,
  model: "deepseek",

  buildRequest({ messages, temperature, maxTokens }) {
    return buildOpenAIRequest({
      endpoint: this.endpoint,
      auth: this.auth,
      model: this.model,
      messages,
      temperature,
      maxTokens,
    });
  },

  parseResponse({ status, text }) {
    const data = JSON.parse(text);
    return parseOpenAIResponse(data);
  },
};
