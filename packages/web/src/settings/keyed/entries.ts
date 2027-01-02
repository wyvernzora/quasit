import type { LiveSettings } from "@quasit/api/internal";

import type { Members } from "../../saved/members.js";
import { jsonObject } from "../../task/test-panel/json-object.js";

/** A model provider with a key of the operator. */
export type KeyedProvider = LiveSettings["providers"][number];

/** Those that the server knows the address and the models of, by their IDs. */
export const knownProviders: ReadonlyMap<string, string> = new Map([
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["google", "Google"],
  ["openrouter", "OpenRouter"],
  ["mistral", "Mistral"],
  ["groq", "Groq"],
  ["deepseek", "DeepSeek"],
  ["xai", "xAI"],
]);

export const titleOf = (providerId: string) => knownProviders.get(providerId) ?? providerId;

/** How a task names a model. */
export const modelText = (providerId: string, modelId: string) => providerId + "/" + modelId;

/** The tasks whose model is one of this provider, by name. */
export const askersOf = (tasks: Members["tasks"], providerId: string) =>
  [...tasks.values()]
    .filter(({ driver, options }) => {
      const read = jsonObject(options);
      const model = "value" in read ? read.value.model : undefined;
      return driver === "inference" && typeof model === "string" && model.startsWith(modelText(providerId, ""));
    })
    .map(({ name }) => name)
    .sort();
