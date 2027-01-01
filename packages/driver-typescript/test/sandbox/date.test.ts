import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { evaluatorFor } from "../support/evaluation.js";
import { contract, lookup, task } from "../support/tasks.js";

const minute = 60_000;
const start = Date.parse("2026-03-04T05:06:07.891Z");

beforeEach(() => {
  // Only the host's Date is fake. The worker keeps a real clock, so the guest sees `start` only if the host hands it over.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
});
afterEach(() => {
  vi.useRealTimers();
});

test("Date.now(), new Date() and Date() give the host's start instant, which holds across a tool call", async () => {
  const held = Promise.withResolvers<{ id: number }>();
  const entered = Promise.withResolvers<null>();
  const execute = vi.fn<HostTool["execute"]>(() => {
    entered.resolve(null);
    return held.promise;
  });
  const root = task(
    "root",
    `export default async (input, { tools }) => {
      const read = () => [Date.now(), new Date().getTime(), Date()];
      const before = read();
      await tools.read({ id: 1 });
      return { before, after: read(), performance: typeof performance, weak: typeof WeakRef };
    }`,
    { tools: [lookup] },
  );
  const { evaluate } = evaluatorFor([root], [{ contract, execute }]);
  const run = evaluate("root", {});
  await entered.promise;
  vi.setSystemTime(start + 5 * minute);
  held.resolve({ id: 1 });
  const instant = [start, start, "Wed Mar 04 2026 05:06:07 GMT+0000"];
  await expect(run).resolves.toEqual({ before: instant, after: instant, performance: "undefined", weak: "undefined" });
});

test("each invocation, a child task's included, sees the instant it started", async () => {
  const execute = vi.fn<HostTool["execute"]>(() => {
    vi.setSystemTime(Date.now() + minute);
    return Promise.resolve({ id: 1 });
  });
  const root = task(
    "root",
    `export default async (input, { tools }) => {
      const own = Date.now();
      await tools.read({ id: 1 });
      const { now } = await tools.child({});
      return { own, child: now, after: Date.now() };
    }`,
    { tools: [lookup, { alias: "child", target: "nested" }] },
  );
  const nested = task("nested", "export default () => ({ now: Date.now() })");
  const { evaluate } = evaluatorFor([root, nested], [{ contract, execute }]);
  await expect(evaluate("root", {})).resolves.toEqual({ own: start, child: start + minute, after: start });
  await expect(evaluate("root", {})).resolves.toEqual({
    own: start + minute,
    child: start + 2 * minute,
    after: start + minute,
  });
});
