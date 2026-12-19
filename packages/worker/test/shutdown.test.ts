import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { connect, codes } from "@quasit/client";
import type { Conversation } from "@quasit/runtime";
import { listen } from "@quasit/worker";

const config = { worker: "general", model: "fake" };
const token = "fixture";

test("shutdown aborts active prompts and disposes sessions before settling credentials", async () => {
  const entered = Promise.withResolvers<AbortSignal>();
  const dispose = vi.fn();
  const trace: string[] = [];
  const conversation: Conversation = {
    prompt({ signal }) {
      entered.resolve(signal);
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          trace.push("aborted");
          reject(new Error("cancelled"));
        });
      });
    },
    dispose() {
      dispose();
      trace.push("disposed");
    },
  };
  const server = await listen({
    token,
    runtime: {
      models: [],
      open: () => Promise.resolve(conversation),
      settle() {
        trace.push("settled");
        return Promise.resolve();
      },
    },
  });
  const client = await connect({ port: server.port, token });
  const job = expect(client.run({ ...config, prompt: "go" })).rejects.toMatchObject({ code: codes.disconnected });
  const signal = await entered.promise;
  await server.close();
  expect(signal.aborted).toBe(true);
  expect(dispose).toHaveBeenCalledOnce();
  expect(trace).toEqual(["aborted", "disposed", "settled"]);
  expect(server.stats()).toMatchObject({ active: 0, closed: 1, cancelled: 1 });
  await job;
});

test("shutdown drains sessions that are still opening when the connection closes", async () => {
  const entered = Promise.withResolvers<undefined>();
  const opening = Promise.withResolvers<Conversation>();
  const dispose = vi.fn();
  const settle = vi.fn(() => Promise.resolve());
  const server = await listen({
    token,
    runtime: {
      models: [],
      open() {
        entered.resolve(undefined);
        return opening.promise;
      },
      settle,
    },
  });
  const client = await connect({ port: server.port, token });
  const job = expect(client.createSession(config)).rejects.toMatchObject({ code: codes.disconnected });
  await entered.promise;
  const closing = server.close();
  await job;
  expect(settle).not.toHaveBeenCalled();
  opening.resolve({ prompt: () => Promise.reject(new Error("unexpected prompt")), dispose });
  await closing;
  expect(dispose).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledBefore(settle);
  expect(server.stats().active).toBe(0);
});

test.each(["shutdown", "disconnect", "timeout", "cancel", "close"] as const)(
  "shutdown waits for runtime cleanup after %s",
  async action => {
    const entered = Promise.withResolvers<undefined>();
    const aborted = Promise.withResolvers<undefined>();
    const cleanup = Promise.withResolvers<undefined>();
    const dispose = vi.fn();
    const settle = vi.fn(() => Promise.resolve());
    const conversation: Conversation = {
      async prompt({ signal }) {
        signal.addEventListener(
          "abort",
          () => {
            aborted.resolve(undefined);
          },
          { once: true },
        );
        entered.resolve(undefined);
        await aborted.promise;
        await cleanup.promise;
        throw new Error("cancelled");
      },
      dispose,
    };
    const server = await listen({
      token,
      runtime: { models: [], open: () => Promise.resolve(conversation), settle },
    });
    const client = await connect({ port: server.port, token });
    const session = await client.createSession({ ...config, timeoutMs: action === "timeout" ? 50 : 10000 });
    const errors = {
      shutdown: codes.disconnected,
      disconnect: codes.disconnected,
      timeout: codes.timeout,
      cancel: codes.cancelled,
      close: codes.cancelled,
    };
    const job = expect(session.prompt({ prompt: "go" })).rejects.toMatchObject({ code: errors[action] });
    await entered.promise;
    if (action === "disconnect") client.close();
    if (action === "cancel") await session.cancel();
    if (action === "close") await session.close();
    if (action !== "shutdown") {
      await aborted.promise;
      await job;
    }
    const closing = server.close();
    await aborted.promise;
    await job;
    await setImmediate();
    try {
      expect(server.stats().active).toBe(0);
      expect(dispose).not.toHaveBeenCalled();
      expect(settle).not.toHaveBeenCalled();
    } finally {
      cleanup.resolve(undefined);
      await closing;
    }
    expect(dispose).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledBefore(settle);
    expect(settle).toHaveBeenCalledOnce();
  },
);
