// sources/ai-models/ovh-gpt-oss.js
import {
  buildOpenAIRequest,
  parseOpenAIResponse,
} from "../server/ai-compat.js";

export default {
  id: "ovh-gpt-oss",
  name: "OVHcloud gpt-oss-120b",
  priority: 6,
  cooldownMs: 30_000,
  endpoint: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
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
