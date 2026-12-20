// sources/ai-models/airforce-gpt4o-mini.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "airforce-gpt4o-mini",
  name: "Airforce GPT-4o-mini",
  priority: 5,
  cooldownMs: 30_000,
  endpoint: "https://api.airforce/v1/chat/completions",
  auth: null,
  model: "gpt-4o-mini",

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
