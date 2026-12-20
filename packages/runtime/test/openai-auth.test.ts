import { expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes } from "../src/index.js";
import { runtimeFor } from "../src/pi.js";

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
  const runtime = runtimeFor(pi, [model]);

  const provider = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
  try {
    await expect(runtime.run({ model, prompt: "go" })).rejects.toMatchObject({
      code: codes.provider,
    });
    expect(provider).toHaveBeenCalledOnce();
    expect(runtime.stats().providerAuthFailures).toBe(count);
  } finally {
    provider.mockRestore();
    await runtime.close();
  }
});
