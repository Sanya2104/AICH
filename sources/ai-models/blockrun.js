// sources/ai-models/blockrun.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "blockrun",
  name: "BlockRun",
  priority: 11,
  cooldownMs: 60_000,
  endpoint: "https://blockrun.ai/api/v1/chat/completions",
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
