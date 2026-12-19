import { afterEach } from "vitest";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { connect, type Tool } from "@quasit/client";
import { listen, type WorkerOptions } from "@quasit/worker";

import { runtimeFor } from "../src/pi.js";

export const token = "fixture-token";
export const config = { worker: "general", model: "faux/faux-1" };
export const outputSchema = {
  type: "object",
  properties: { count: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

export async function setup(overrides: Partial<WorkerOptions> = {}, contextWindow = 128000) {
  const credentials = new InMemoryCredentialStore();
  const pi = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
  });
  const provider = fauxProvider({ models: [{ id: "faux-1", contextWindow }] });
  pi.registerNativeProvider(provider.provider);
  const runtime = runtimeFor(pi, [config.model]);
  const server = await listen({ token, runtime, ...overrides });
  cleanup.push(() => server.close());
  const client = await connect({ port: server.port, token: overrides.token ?? token });
  return { server, client, provider, pi, credentials };
}

export function tool(execute: Tool["execute"]): Tool {
  return { name: "lookup", description: "Find item", inputSchema: { type: "object" }, execute };
}
