// sources/ai-models/vireonix.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "vireonix",
  name: "Vireonix",
  priority: 12,
  cooldownMs: 60_000,
  endpoint: "https://vireonix.ai/v1/chat/completions",
  auth: null,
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
