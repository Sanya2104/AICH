// sources/ai-models/ch-at.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "ch-at",
  name: "ch.at",
  priority: 13,
  cooldownMs: 60_000,
  endpoint: "https://ch.at/v1/chat/completions",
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
