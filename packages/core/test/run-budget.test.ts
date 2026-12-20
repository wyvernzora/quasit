import { expect, it, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";

import { fixture } from "./budget-fixture.js";

it("reserves the last call once across siblings and resets capacity for a new run", async () => {
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name === "child") return call("write", {});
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
  [{ maxConcurrency: 1 }, codes.busy],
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
      if (name === "child") return {};
      const child = call("child", {});
      await disposing.promise;
      await expect(call("write", {})).rejects.toMatchObject({ code: codes.busy });
      finish.resolve(undefined);
      await child;
      return call("write", {});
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
        expect(limits).toMatchObject({ maxDepth: 1, maxConcurrency: 1, maxToolCalls: 0, maxModelRequests: 2 });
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
      if (name === "root") await Promise.all([handle.call("child", {}), handle.call("child", {})]);
      else {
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

it("charges each reported token once, including partial usage, even when a runtime catches the error", async () => {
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
        if (name === "root") handle.emit({ type: "progress", text: "📦" });
        return handle.call(name === "root" ? "child" : "write", input);
      },
      { maxBytes },
    );
    const running = engine.invoke("root", data);
    if (maxBytes === bytes) await expect(running).resolves.toMatchObject({ output: data });
    else await expect(running).rejects.toMatchObject({ code: codes.limit });
    await engine.close();
  }
});

it("rejects an oversized repeated subtree before opening without expanding it", async () => {
  const { engine, open } = fixture(() => Promise.resolve({}));
  let data: JsonObject = {};
  for (let i = 0; i < 45; i++) data = { a: data, b: data };
  await expect(engine.invoke("root", data)).rejects.toMatchObject({ code: codes.limit });
  expect(open).not.toHaveBeenCalled();
  await engine.close();
});

it("does not spend a parent request when the child cannot reserve it", async () => {
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "root") await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.limit });
      handle.reserveModelRequest?.();
      return {};
    },
    { maxModelRequests: 1 },
    { maxModelRequests: 0 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  await engine.close();
});

it("can use a sibling's slot after the sibling finishes", async () => {
  const first = Promise.withResolvers<undefined>();
  const { engine, write } = fixture(
    async (handle, name, input) => {
      if (name === "root") {
        const a = handle.call("child", { first: true });
        const b = handle.call("child", {});
        await a;
        first.resolve(undefined);
        return b;
      }
      if (input.first) return {};
      expect(handle.limits.maxConcurrency).toBe(0);
      await first.promise;
      expect(handle.limits.maxConcurrency).toBe(1);
      return handle.call("write", {});
    },
    { maxConcurrency: 2 },
  );
  await engine.invoke("root", {});
  expect(write).toHaveBeenCalledOnce();
  await engine.close();
});

it("rejects invalid ceilings at registration and a zero deadline before opening", async () => {
  for (const maxDepth of [NaN, Infinity, -1, 1.5])
    expect(() => fixture(() => Promise.resolve({}), { maxDepth })).toThrow();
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
