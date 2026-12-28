import { setTimeout as delay } from "node:timers/promises";

import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";

import type { Tool } from "../../src/driver/contract.js";
import { config, tool, setup } from "../support/fixture.js";

test.each(["cancel", "timeout", "shutdown"])(
  "aborts callback on %s and releases capacity without replay",
  async action => {
    const { runtime, provider } = await setup({ maxSessions: 1 });
    const entered = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<string>();
    const execute = vi.fn<Tool["execute"]>((_, { signal }) => {
      entered.resolve(signal);
      return release.promise;
    });
    provider.setResponses([message(call("lookup", {})), message("must not run")]);
    const controller = new AbortController();
    const pending = runtime.run({
      ...config,
      tools: [tool(execute)],
      prompt: "go",
      timeoutMs: action === "timeout" ? 200 : 3000,
      signal: controller.signal,
    });
    const signal = await entered.promise;
    const waiter = runtime.createSession(config).then(
      session => session.close(),
      (error: unknown) => error,
    );
    expect(runtime.stats().waiting).toBe(1);
    if (action === "cancel") {
      controller.abort();
    }
    if (action === "shutdown") {
      void runtime.close();
    }
    const code = action === "timeout" ? codes.timeout : codes.cancelled;
    await expect(pending).rejects.toMatchObject({ code });
    expect(signal.aborted).toBe(true);
    release.resolve("late");
    await expect(waiter).resolves.toEqual(
      action === "shutdown" ? expect.objectContaining({ code: codes.closed }) : undefined,
    );
    await vi.waitFor(() => {
      expect(runtime.stats().active).toBe(0);
    });
    await delay(10);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(provider.state.callCount).toBe(1);
  },
);

test("shutdown propagates to active inference, even before the first model token", async () => {
  const { runtime, provider } = await setup();
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<string>();
  provider.setResponses([
    async (_, options) => {
      if (options?.signal) {
        entered.resolve(options.signal);
      }
      return message(await release.promise);
    },
  ]);
  const pending = runtime.run({ ...config, prompt: "begin" });
  const signal = await entered.promise;
  const shutdown = runtime.close();
  await expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  await vi.waitFor(() => {
    expect(signal.aborted).toBe(true);
  });
  expect(runtime.stats().active).toBe(1);
  release.resolve("late");
  await shutdown;
  expect(runtime.stats().active).toBe(0);
});

test("the prompt deadline interrupts Pi retry backoff", async () => {
  const { runtime, provider } = await setup();
  provider.setResponses([
    message("", { stopReason: "error", errorMessage: "503 Service Unavailable" }),
    message("late"),
  ]);
  await expect(runtime.run({ ...config, prompt: "go", timeoutMs: 250 })).rejects.toMatchObject({
    code: codes.timeout,
  });
  await runtime.close();
  expect(runtime.stats()).toMatchObject({ active: 0, retries: { provider: 1 } });
  expect(provider.state.callCount).toBe(1);
});

test("elapsed time before the timeout callback runs prevents the first inference request", async () => {
  const { runtime, provider } = await setup();
  const session = await runtime.createSession({ ...config, timeoutMs: 1000 });
  provider.setResponses([message("unexpected")]);
  let time = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (time += 2000));
  try {
    await expect(session.prompt({ prompt: "go", outputSchema: { type: "object" } })).rejects.toMatchObject({
      code: codes.timeout,
    });
    expect(provider.state.callCount).toBe(0);
  } finally {
    clock.mockRestore();
  }
});
