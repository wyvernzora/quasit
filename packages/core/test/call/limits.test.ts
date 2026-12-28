import { expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { fixture } from "../support/budget.js";

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const pending = <T>(work: Promise<T>) => Promise.race([work, sleep(50).then(() => "still pending")]);

it("keeps a slot handed to a waiter occupied for the next call", async () => {
  const gates = [0, 1, 2, 3].map(() => Promise.withResolvers<undefined>());
  const entered = [0, 1, 2, 3].map(() => Promise.withResolvers<undefined>());
  const counts = { active: 0, peak: 0 };
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        const n = Number(input.n);
        counts.peak = Math.max(counts.peak, ++counts.active);
        entered[n]?.resolve(undefined);
        await gates[n]?.promise;
        counts.active--;
        return {};
      }
      const calls = [0, 1, 2].map(n => call("child", { n }));
      await entered[1]?.promise;
      gates[0]?.resolve(undefined);
      // The third call runs in the first call's slot. A fourth must wait behind both.
      await entered[2]?.promise;
      calls.push(call("child", { n: 3 }));
      await sleep(20);
      for (const gate of gates) {
        gate.resolve(undefined);
      }
      await Promise.all(calls);
      return {};
    },
    { maxConcurrency: 2 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(counts).toEqual({ active: 0, peak: 2 });
  await engine.close();
});

it("lets a grandchild go back up to the ceiling below a child limited to one call", async () => {
  const seen: number[] = [];
  const { engine } = fixture(
    async ({ call, limits }, name) => {
      seen.push(limits.maxConcurrency);
      if (name === "root") {
        return call("child", {});
      }
      if (name === "child") {
        return call("grandchild", {});
      }
      return {};
    },
    { maxConcurrency: 4 },
    { maxConcurrency: 1 },
    undefined,
    {},
    {},
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(seen).toEqual([4, 1, 4]);
  await engine.close();
});

it("counts a waiting call against maxToolCalls when it is made, even if it never runs", async () => {
  const left: Record<string, number> = {};
  const { engine, write } = fixture(
    async (handle, name) => {
      if (name === "root") {
        left.rootBefore = handle.limits.maxToolCalls;
        await handle.call("child", {});
        left.rootAfter = handle.limits.maxToolCalls;
        return {};
      }
      void handle.call("write", {}).catch(() => undefined);
      left.childRunning = handle.limits.maxToolCalls;
      // The child returns while this call still waits, so it dies in the queue.
      void handle.call("write", {}).catch(() => undefined);
      left.childWaiting = handle.limits.maxToolCalls;
      return {};
    },
    { maxConcurrency: 1, maxToolCalls: 10 },
  );
  write.mockImplementation(async input => {
    await sleep(20);
    return input;
  });
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(write).toHaveBeenCalledOnce();
  expect(left).toEqual({ rootBefore: 10, childRunning: 8, childWaiting: 7, rootAfter: 7 });
  await engine.close();
});

it.each([codes.invalid, codes.limit])("cancels a waiter whose caller throws its own %s failure", async code => {
  const ran: unknown[] = [];
  let queued: Promise<unknown> = Promise.resolve();
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        ran.push(input.n);
        await sleep(20);
        return {};
      }
      void call("child", { n: 0 }).catch(() => undefined);
      queued = call("child", { n: 1 }).catch((error: unknown) => error);
      throw new QuasitError(code, "Caller failed");
    },
    { maxConcurrency: 1 },
  );
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code });
  await expect(pending(queued)).resolves.toMatchObject({ code: codes.cancelled });
  expect(ran).toEqual([0]);
  await engine.close();
});

it("charges a child's input once, so a child whose input takes most of the byte budget still runs", async () => {
  // The root's input takes 2 bytes and the child's 61, which leaves 37 for the child's own output of 2.
  const { engine } = fixture(
    async ({ call }, name) => (name === "root" ? call("child", { text: "x".repeat(50) }) : {}),
    { maxBytes: 100 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
});
