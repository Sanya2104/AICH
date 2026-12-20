// sources/ai-models/pollinations-mistral.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "pollinations-mistral",
  name: "Pollinations Mistral",
  priority: 3,
  cooldownMs: 20_000,
  endpoint: "https://text.pollinations.ai/openai",
  auth: null,
  model: "mistral",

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
