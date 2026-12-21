// sources/ai-models/index.js
// Реестр AI-моделей. Явный import — новый файл + строка в массиве.
// Не путать с корневым index.js (main entry приложения).

import freellmapi from "./freellmapi.js";
import aiai from "./aiai-by.js";
import claudexia from "./claudexia.js";
import kiloAuto from "./kilo-auto.js";
import pollinationsOpenai from "./pollinations-openai.js";
import pollinationsMistral from "./pollinations-mistral.js";
import pollinationsDeepseek from "./pollinations-deepseek.js";
import airforceGpt4oMini from "./airforce-gpt4o-mini.js";
import ovhGptOss from "./ovh-gpt-oss.js";
import llm7Default from "./llm7-default.js";
import llm7Deepseek from "./llm7-deepseek.js";
import llm7Gemini from "./llm7-gemini.js";
import hackclub from "./hackclub.js";
import blockrun from "./blockrun.js";
import vireonix from "./vireonix.js";
import chAt from "./ch-at.js";

export const AI_MODELS = [
  freellmapi,
  aiai,
  claudexia,
  kiloAuto,
  pollinationsOpenai,
  pollinationsMistral,
  pollinationsDeepseek,
  airforceGpt4oMini,
  ovhGptOss,
  llm7Default,
  llm7Deepseek,
  llm7Gemini,
  hackclub,
  blockrun,
  vireonix,
  chAt,
];
