import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";

import { config, setup } from "../support/fixture.js";
import { scriptUsage } from "../support/script-usage.js";

test("a credential store read failure is counted before inference without exposing details", async () => {
  const { runtime, provider, credentials } = await setup();
  const session = await runtime.createSession(config);
  const read = vi.spyOn(credentials, "read").mockRejectedValue(new Error("private-store"));
  await expect(session.prompt({ prompt: "go" })).rejects.toMatchObject({ code: codes.provider });
  expect(read).toHaveBeenCalled();
  expect(provider.state.callCount).toBe(0);
  const after = runtime.stats();
  expect(after.providerAuthFailures).toBe(1);
  expect(after.lastProviderAuthFailure).toBeGreaterThan(0);
  expect(JSON.stringify(after)).not.toContain("private");
});

test("usage is counted once when an answer exceeds the byte limit", async () => {
  const { runtime, provider, pi } = await setup();
  scriptUsage(pi, { input: 8, cacheRead: 1, cacheWrite: 2, output: 10, totalTokens: 21 });
  provider.setResponses([message("x".repeat(40))]);
  await expect(runtime.run({ ...config, prompt: "go", maxOutputBytes: 41 })).rejects.toMatchObject({
    code: codes.limit,
  });
  expect(runtime.stats()).toMatchObject({ inputTokens: 11, outputTokens: 10, failed: 1, active: 0 });
  expect(provider.state.callCount).toBe(1);
});
