import { setTimeout as delay } from "node:timers/promises";

import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { type Tool } from "@quasit/client";
import { codes } from "@quasit/protocol";

import { config, tool, setup } from "./fixture.js";

test.each(["cancel", "timeout", "disconnect"])(
  "aborts callback on %s and releases capacity without replay",
  async action => {
    const { client, provider, server } = await setup({ maxSessions: 1 });
    const entered = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<string>();
    const execute = vi.fn<Tool["execute"]>((_, { signal }) => {
      entered.resolve(signal);
      return release.promise;
    });
    provider.setResponses([message(call("lookup", {})), message("must not run")]);
    const controller = new AbortController();
    const pending = client.run({
      ...config,
      tools: [tool(execute)],
      prompt: "go",
      timeoutMs: action === "timeout" ? 200 : 3000,
      signal: controller.signal,
    });
    const signal = await entered.promise;
    await expect(client.createSession(config)).rejects.toMatchObject({ code: codes.busy });
    if (action === "cancel") controller.abort();
    if (action === "disconnect") client.close();
    const code = action === "cancel" ? codes.cancelled : action === "timeout" ? codes.timeout : codes.disconnected;
    await expect(pending).rejects.toMatchObject({ code });
    expect(signal.aborted).toBe(true);
    release.resolve("late");
    await vi.waitFor(() => {
      expect(server.stats().active).toBe(0);
    });
    await delay(10);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(provider.state.callCount).toBe(1);
  },
);

test("disconnect propagates to active inference, even before the first model token", async () => {
  const { client, server, provider } = await setup();
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<string>();
  provider.setResponses([
    async (_, options) => {
      if (options?.signal) entered.resolve(options.signal);
      return message(await release.promise);
    },
  ]);
  const pending = client.run({ ...config, prompt: "begin" });
  const signal = await entered.promise;
  client.close();
  await expect(pending).rejects.toMatchObject({ code: codes.disconnected });
  await vi.waitFor(() => {
    expect(signal.aborted).toBe(true);
  });
  release.resolve("late");
  expect(server.stats().active).toBe(0);
});

test("the prompt deadline interrupts Pi retry backoff", async () => {
  const { client, provider, server } = await setup();
  provider.setResponses([
    message("", { stopReason: "error", errorMessage: "503 Service Unavailable" }),
    message("late"),
  ]);
  await expect(client.run({ ...config, prompt: "go", timeoutMs: 250 })).rejects.toMatchObject({
    code: codes.timeout,
  });
  expect(server.stats()).toMatchObject({ active: 0, retries: { provider: 1 } });
  expect(provider.state.callCount).toBe(1);
});

test("elapsed time before the timeout callback runs prevents the first inference request", async () => {
  const { client, provider } = await setup();
  const session = await client.createSession({ ...config, timeoutMs: 1000 });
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
