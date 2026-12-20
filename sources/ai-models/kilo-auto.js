// sources/ai-models/kilo-auto.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "kilo-auto",
  name: "Kilo Auto",
  priority: 100,
  cooldownMs: 300_000,
  endpoint: "https://api.kilo.ai/api/gateway/chat/completions",
  auth: "Bearer anonymous",
  model: "kilo-auto/free",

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
