import { expect, onTestFinished, test, vi } from "vitest";

import { codes, connect } from "@quasit/client";
import { listen } from "@quasit/worker";

import { createRuntime } from "../src/create-runtime.js";

import { config, credentials } from "./codex-worker.js";

const auth = {
  code: codes.provider,
  message: "Provider authentication failed. Check the worker's provider credentials.",
};
const model = {
  code: codes.unavailable,
  message: "Model unavailable at the provider. Check the model ID and account access.",
};
const other = { code: codes.provider, message: "Model did not complete the turn" };

function http(status: number, code: string, message = "private-error") {
  return () => Response.json({ error: { code, message } }, { status });
}

function stream(event: unknown) {
  return () =>
    new Response("data: " + JSON.stringify(event) + "\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

const expired = { code: "token_expired", message: "private-error" };
const missing = { code: "model_not_found", message: "private-error" };

test.each([
  ["expired token", http(403, "token_expired"), auth, 1],
  ["inaccessible model", http(404, "model_not_found"), model, 0],
  ["unrelated 404", http(404, "not_found"), other, 0],
  ["unrelated 403 detail", http(403, "invalid_request_error", "token_expired: private-error"), other, 0],
  ["model code with misleading detail", http(404, "model_not_found", "token_expired: private-error"), model, 0],
  ["non-JSON 403", () => new Response("private-error", { status: 403 }), other, 0],
  ["stream error", stream({ type: "error", code: "authentication_error", message: "private-error" }), auth, 1],
  ["nested error", stream({ type: "error", error: expired }), auth, 1],
  ["failed sign-in", stream({ type: "response.failed", response: { error: expired } }), auth, 1],
  ["missing model", stream({ type: "response.failed", response: { error: missing } }), model, 0],
  [
    "unrelated detail",
    stream({ type: "error", code: "invalid_request_error", message: "token_expired: private-error" }),
    other,
    0,
  ],
  ["model failure after auth retry", http(404, "model_not_found"), model, 1, http(403, "token_expired")],
] as const)(
  "reports Codex %s without exposing the provider body",
  async (_, response, expected, count, initial?: () => Response) => {
    const store = credentials();
    store.save("initial");
    const localFetch = globalThis.fetch;
    const provider = vi.fn(() => Promise.resolve(response()));
    if (initial) provider.mockResolvedValueOnce(initial());
    vi.stubGlobal("WebSocket", undefined);
    vi.stubGlobal("fetch", provider);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const runtime = await createRuntime({ models: [config.model], authPath: store.authPath });
    const token = "private-worker";
    const server = await listen({ runtime, token, metrics: { port: 0 } });
    onTestFinished(() => server.close());
    const client = await connect({ port: server.port, token });
    await expect(client.run({ ...config, prompt: "private-task" })).rejects.toMatchObject(expected);
    expect(provider).toHaveBeenCalled();
    const scrape = await localFetch("http://127.0.0.1:" + String(server.metricsPort) + "/metrics");
    const body = await scrape.text();
    expect(body).toContain("quasit_provider_auth_failures_total " + String(count) + "\n");
    expect(body).not.toContain("private-");
  },
);
