import { type AuthResult, createProvider, type Model, type Provider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import type { OwnModel, OwnProvider } from "../driver/contract.js";

/** The key goes nowhere but to the address that it is in one object with. */
export type KeyAndAddress = Readonly<Pick<OwnProvider, "key" | "address">>;

/** The OpenAI library would add what the process has of these to each request. */
const withoutAccount = { "OpenAI-Organization": null, "OpenAI-Project": null };

const noCosts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Pi passes what is stored under the same ID and a way to the environment. Neither is looked at. */
const authOf = (held: KeyAndAddress | undefined): AuthResult | undefined =>
  held && { auth: { apiKey: held.key, baseUrl: held.address, headers: withoutAccount } };

const chatModel = (
  { id: provider, address }: OwnProvider,
  { id, contextTokens, outputTokens, reasoning }: OwnModel,
): Model<"openai-completions"> => ({
  ...{ id, name: id, provider, api: "openai-completions", baseUrl: address, reasoning, input: ["text"], cost: noCosts },
  contextWindow: contextTokens,
  maxTokens: outputTokens,
  // Some servers refuse the option.
  compat: { supportsStore: false },
});

/** Pi asks for the key and the address at each request, and sends nothing without them. */
export const ownProvider = (provider: OwnProvider, held: () => KeyAndAddress | undefined): Provider =>
  createProvider({
    id: provider.id,
    baseUrl: provider.address,
    auth: { apiKey: { name: "API key", resolve: () => Promise.resolve(authOf(held())) } },
    models: provider.models.map(model => chatModel(provider, model)),
    api: openAICompletionsApi(),
  });
