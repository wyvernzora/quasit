import { expect, onTestFinished, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { openInferenceDriver } from "../../src/driver/create.js";
import { config, credentials } from "../support/codex/runtime.js";

const auth = {
  code: codes.provider,
  message: "Provider authentication failed. Check the provider credentials.",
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

test.each([
  ["expired token", http(403, "token_expired"), auth, 1],
  ["inaccessible model", http(404, "model_not_found"), model, 0],
  ["non-JSON 403", () => new Response("private-error", { status: 403 }), other, 0],
  ["stream error", stream({ type: "error", code: "authentication_error", message: "private-error" }), auth, 1],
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

    const provider = vi.fn(() => Promise.resolve(response()));
    if (initial) {
      provider.mockResolvedValueOnce(initial());
    }
    vi.stubGlobal("WebSocket", undefined);
    vi.stubGlobal("fetch", provider);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const runtime = await openInferenceDriver({ models: [config.model], authPath: store.authPath });
    onTestFinished(() => runtime.close());

    await expect(runtime.run({ ...config, prompt: "private-task" })).rejects.toMatchObject(expected);
    expect(provider).toHaveBeenCalled();
    expect(runtime.stats().providerAuthFailures).toBe(count);
  },
);
