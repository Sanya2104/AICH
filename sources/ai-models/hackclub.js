// sources/ai-models/hackclub.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "hackclub",
  name: "Hack Club AI",
  priority: 10,
  cooldownMs: 30_000,
  endpoint: "https://ai.hackclub.com/chat/completions",
  auth: null,
  model: "qwen/qwen3-32b",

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
