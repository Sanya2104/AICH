// sources/ai-models/llm7-default.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "llm7-default",
  name: "LLM7 default",
  priority: 7,
  cooldownMs: 30_000,
  endpoint: "https://api.llm7.io/v1/chat/completions",
  auth: "Bearer unused",
  model: "default",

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
