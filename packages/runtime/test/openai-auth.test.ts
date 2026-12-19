import { expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, connect } from "@quasit/client";
import { listen } from "@quasit/worker";

import { runtimeFor } from "../src/pi.js";

import { token } from "./fixture.js";

function httpError(status: number, code: string) {
  return Response.json({ error: { type: "invalid_request_error", code, message: "private-error" } }, { status });
}

function streamError(code: string, message: string) {
  const event = JSON.stringify({ type: "error", code, message });
  return new Response("data: " + event + "\n\ndata: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test.each([
  ["HTTP 403", httpError(403, "token_expired"), 1],
  ["HTTP 400", httpError(400, "invalid_grant"), 1],
  ["HTTP 401", httpError(401, "invalid_api_key"), 1],
  ["stream error", streamError("token_expired", "private-error"), 1],
  ["unrelated stream error", streamError("invalid_request_error", "token_expired: private-error"), 0],
] as const)("counts authentication failures once through Pi's OpenAI adapter for %s", async (_, response, count) => {
  const model = "openai/gpt-4.1";
  const credentials = new InMemoryCredentialStore();
  await credentials.modify("openai", () => Promise.resolve({ type: "api_key", key: "test-key-no-inference" }));
  const pi = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  const server = await listen({ runtime: runtimeFor(pi, [model]), token, metrics: { port: 0 } });
  const localFetch = globalThis.fetch;
  const provider = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
  try {
    const client = await connect({ port: server.port, token });
    await expect(client.run({ worker: "general", model, prompt: "go" })).rejects.toMatchObject({
      code: codes.provider,
    });
    expect(provider).toHaveBeenCalledOnce();
    const scrape = await localFetch("http://127.0.0.1:" + String(server.metricsPort) + "/metrics");
    const body = await scrape.text();
    expect(body).toContain("quasit_provider_auth_failures_total " + String(count) + "\n");
    expect(body).not.toContain("private-error");
  } finally {
    provider.mockRestore();
    await server.close();
  }
});
