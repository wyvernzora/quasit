import { getEventListeners } from "node:events";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, connect } from "@quasit/client";
import { listen } from "@quasit/worker";

test("aborting a connection stops active tools synchronously and skips queued calls", async () => {
  const controller = new AbortController();
  const token = "test";
  const worker = await listen({
    token,
    runtime: {
      models: [{ id: "test", reasoningEfforts: [] }],
      open: () =>
        Promise.resolve({
          async prompt({ call }) {
            await Promise.all([call("first", {}), call("second", {})]);
            return { type: "text", text: "unexpected" };
          },
          dispose: vi.fn(),
        }),
      settle: () => Promise.resolve(),
    },
  });
  onTestFinished(() => worker.close());
  const client = await connect({ port: worker.port, token, signal: controller.signal });
  onTestFinished(() => {
    client.close();
  });
  const second = vi.fn(() => 0);
  let stopped = false;
  const tool = { description: "test", inputSchema: { type: "object" } };
  await expect(
    client.run({
      worker: "general",
      model: "test",
      prompt: "run",
      tools: [
        {
          ...tool,
          name: "first",
          execute(_, { signal }) {
            controller.abort();
            stopped = signal.aborted;
            return 0;
          },
        },
        { ...tool, name: "second", execute: second },
      ],
    }),
  ).rejects.toMatchObject({ code: codes.disconnected });
  expect(second).not.toHaveBeenCalled();
  expect(stopped).toBe(true);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});

test("closing a connection detaches its listener from a shared signal", async () => {
  const { signal } = new AbortController();
  const token = "test";
  const worker = await listen({
    token,
    runtime: {
      models: [],
      open: () => Promise.reject(new Error("Unexpected session")),
      settle: () => Promise.resolve(),
    },
  });
  onTestFinished(() => worker.close());
  const client = await connect({ port: worker.port, token, signal });
  client.close();
  expect(getEventListeners(signal, "abort")).toHaveLength(0);
});
