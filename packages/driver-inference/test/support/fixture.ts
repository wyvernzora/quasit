import { afterEach } from "vitest";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";

import type { Tool, InferenceDriverOptions } from "../../src/driver/contract.js";
import { runtimeFor } from "../../src/pi/backend.js";

export const config = { model: "faux/faux-1" };
export const outputSchema = {
  type: "object",
  properties: { count: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) {
    await close();
  }
});

export async function setup(overrides: InferenceDriverOptions = {}, contextWindow = 128000) {
  const credentials = new InMemoryCredentialStore();
  const pi = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
  });
  const provider = fauxProvider({ models: [{ id: "faux-1", contextWindow }] });
  pi.registerNativeProvider(provider.provider);
  const runtime = runtimeFor(pi, [config.model], overrides);
  cleanup.push(() => runtime.close());
  return { runtime, provider, pi, credentials };
}

export function tool(execute: Tool["execute"]): Tool {
  return { name: "lookup", description: "Find item", inputSchema: { type: "object" }, execute };
}
