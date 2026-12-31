import { expect, it, onTestFinished, vi } from "vitest";

import { codes, type JsonObject, limitsFor } from "@quasit/core";

import { RunBudget } from "../../dist/budget/run.js";
import { fixture } from "../support/budget.js";

it("reserves the last call once across siblings and resets capacity for a new run", async () => {
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name === "child") {
        return call("write", {});
      }
      const outcomes = await Promise.allSettled([call("child", {}), call("child", {})]);
      expect(outcomes).toMatchObject([{ status: "fulfilled" }, { status: "rejected", reason: { code: codes.limit } }]);
      return {};
    },
    { maxToolCalls: 3 },
  );
  await engine.invoke("root", {});
  await engine.invoke("root", {});
  expect(write).toHaveBeenCalledTimes(2);
  await engine.close();
});

it.each([
  [{ maxDepth: 1 }, codes.limit],
  [{ maxToolCalls: 1 }, codes.limit],
] as const)("rejects nested work promptly with %j", async (limits, code) => {
  const { engine, write } = fixture(({ call }, name) => call(name === "root" ? "child" : "write", {}), limits);
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code });
  expect(write).not.toHaveBeenCalled();
  await engine.close();
});

it("keeps the slot through disposal and returns it to the caller afterwards", async () => {
  const disposing = Promise.withResolvers<undefined>();
  const finish = Promise.withResolvers<undefined>();
  const { engine, dispose, write } = fixture(
    async ({ call }, name) => {
      if (name === "child") {
        return {};
      }
      const child = call("child", {});
      await disposing.promise;
      const waiting = call("write", {});
      await new Promise(resolve => setImmediate(resolve));
      expect(write).not.toHaveBeenCalled();
      finish.resolve(undefined);
      await child;
      return waiting;
    },
    { maxConcurrency: 1 },
  );
  dispose.mockImplementationOnce(() => {
    disposing.resolve(undefined);
    return finish.promise;
  });
  await engine.invoke("root", {});
  expect(write).toHaveBeenCalledOnce();
  await engine.close();
});

it("honors tighter subtree limits without exhausting siblings", async () => {
  const { engine, write } = fixture(
    async ({ call, limits }, name) => {
      if (name === "child") {
        expect(limits).toMatchObject({ maxDepth: 1, maxConcurrency: 2, maxToolCalls: 0, maxModelRequests: 2 });
        return call("write", {});
      }
      await expect(call("child", {})).rejects.toMatchObject({ code: codes.limit });
      return call("write", {});
    },
    { maxDepth: 2, maxConcurrency: 2, maxModelRequests: 2 },
    { maxToolCalls: 0, maxModelRequests: 10 },
  );
  await engine.invoke("root", {});
  expect(write).toHaveBeenCalledOnce();
  await engine.close();
});

it("reserves provider attempts before two children can spend the last request", async () => {
  const attempt = vi.fn();
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "root") {
        await Promise.all([handle.call("child", {}), handle.call("child", {})]);
      } else {
        handle.reserveModelRequest?.();
        attempt();
      }
      return {};
    },
    { maxModelRequests: 1 },
  );
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
  await engine.close();
  expect(attempt).toHaveBeenCalledOnce();
});

it("charges each reported token once, including partial usage, even when a driver catches the error", async () => {
  const onEvent = vi.fn();
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "child") {
        handle.emit({
          type: "usage",
          usage: { complete: true, input: 1, output: 2, reasoning: 1, cacheRead: 1, cacheWrite: 1, totalTokens: 5 },
        });
      } else {
        await handle.call("child", {});
        handle.emit({ type: "usage", usage: { complete: false, input: 2, output: 2, reasoning: 2, cacheWrite1h: 1 } });
        expect(handle.limits.maxTokens).toBe(0);
        expect(() => {
          handle.emit({ type: "usage", usage: { complete: false, input: 1 } });
        }).toThrow();
      }
      return {};
    },
    { maxTokens: 10 },
  );
  await expect(engine.invoke("root", {}, { onEvent })).rejects.toMatchObject({ code: codes.limit });
  await engine.close();
  expect(onEvent).toHaveBeenCalledTimes(3);
});

it("counts compact UTF-8 JSON and progress once across root, task and host boundaries", async () => {
  const data = { "🔑": [true, null, -1, { q: '"' }] };
  const bytes = Buffer.byteLength(JSON.stringify(data)) * 6 + 4;
  for (const maxBytes of [bytes, bytes - 1]) {
    const { engine } = fixture(
      (handle, name, input) => {
        if (name === "root") {
          handle.emit({ type: "progress", text: "📦" });
        }
        return handle.call(name === "root" ? "child" : "write", input);
      },
      { maxBytes },
    );
    const running = engine.invoke("root", data);
    if (maxBytes === bytes) {
      await expect(running).resolves.toMatchObject({ output: data });
    } else {
      await expect(running).rejects.toMatchObject({ code: codes.limit });
    }
    await engine.close();
  }
});

it("rejects an oversized repeated subtree before opening without expanding it", async () => {
  const { engine, open } = fixture(() => Promise.resolve({}));
  let data: JsonObject = {};
  for (let i = 0; i < 45; i++) {
    data = { a: data, b: data };
  }
  await expect(engine.invoke("root", data)).rejects.toMatchObject({ code: codes.limit });
  expect(open).not.toHaveBeenCalled();
  await engine.close();
});

it("does not spend a parent request when the child cannot reserve it", async () => {
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "root") {
        await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.limit });
      }
      handle.reserveModelRequest?.();
      return {};
    },
    { maxModelRequests: 1 },
    { maxModelRequests: 0 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  await engine.close();
});

it("a child of a saturated parent makes its own calls up to its own limit", async () => {
  const entered = Promise.withResolvers<undefined>();
  let active = 0;
  const { engine, write } = fixture(
    async ({ call, limits }, name) => {
      if (name === "root") {
        return Promise.all([call("child", {}), call("child", {})]).then(() => ({}));
      }
      expect(limits.maxConcurrency).toBe(2);
      await Promise.all([call("write", {}), call("write", {})]);
      return {};
    },
    { maxConcurrency: 2, timeoutMs: 1000 },
  );
  // Each write holds until both children have both of theirs in flight.
  write.mockImplementation(async input => {
    if (++active === 4) {
      entered.resolve(undefined);
    }
    await entered.promise;
    return input;
  });
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(write).toHaveBeenCalledTimes(4);
  await engine.close();
});

it("rejects invalid ceilings at registration and a zero deadline before opening", async () => {
  for (const maxDepth of [NaN, Infinity, -1, 1.5]) {
    expect(() => fixture(() => Promise.resolve({}), { maxDepth })).toThrow();
  }
  const { engine, open } = fixture(() => Promise.resolve({}), { timeoutMs: 0 });
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.timeout });
  expect(open).not.toHaveBeenCalled();
  await engine.close();
});

it("uses known categories as a floor when the harness fills an absent total with zero", async () => {
  const { engine } = fixture(
    handle => {
      handle.emit({
        type: "usage",
        usage: { complete: true, totalTokens: 0, input: 10000, output: 200, cacheRead: 0, cacheWrite: 0 },
      });
      return Promise.resolve({});
    },
    { maxTokens: 10 },
  );
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
  await engine.close();
});

it("gives a root invocation under no limits the default ceilings that count usage", async () => {
  let seen: JsonObject = {};
  const { engine } = fixture(({ limits }) => {
    seen = { ...limits };
    return Promise.resolve({});
  });
  await engine.invoke("root", {});
  await engine.close();
  // The root input `{}` has already been charged its 2 bytes.
  expect(seen).toMatchObject({
    maxToolCalls: 100000,
    maxModelRequests: 10000,
    maxTokens: 100000000,
    maxBytes: 67108862,
  });
});

it("leaves no deadline timer behind for a child call refused for its input's size", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { engine, open } = fixture(
      async ({ call }, name) => {
        if (name !== "root") {
          return {};
        }
        await expect(call("child", {})).rejects.toMatchObject({ code: codes.limit });
        return {};
      },
      {},
      { maxBytes: 1 },
    );
    await engine.invoke("root", {});
    await engine.close();
    expect(open).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each(["the process", "the host"])(
  "a child refused as it is made leaves no timer, by the clock of %s",
  async whose => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    let isOver = false;
    // The parent's time ends right after the child's timer was armed.
    const now = () => {
      isOver ||= vi.getTimerCount() > 1;
      return isOver ? 1000 : 0;
    };
    const isHosts = whose === "the host";
    if (!isHosts) {
      vi.spyOn(performance, "now").mockImplementation(now);
    }
    const counting = isHosts ? { clock: { now } } : {};
    const parent = new RunBudget(limitsFor({ timeoutMs: 1000 }), new AbortController().signal, undefined, counting);
    expect(() => parent.child()).toThrow(expect.objectContaining({ code: codes.timeout }));
    await parent.deadline.observe(Promise.resolve({}));
    expect(vi.getTimerCount()).toBe(0);
  },
);
