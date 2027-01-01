import { expect, test } from "vitest";

import { runSpan } from "../../src/trace/timing.js";
import type { Call } from "../../src/trace/call-tree.js";

const call = (startedAt: number, extra: Partial<Call> = {}): Call => ({
  ...{ id: "c", name: "t", driver: "http", task: false, status: "succeeded", startedAt },
  ...{ messages: [], retries: [], children: [] },
  ...extra,
});

test("a run of 200,000 calls spans to its latest end", () => {
  const root = call(0, { durationMs: 10 });
  const calls = [root, ...Array.from({ length: 200_000 }, (_, index) => call(index, { durationMs: 5 }))];
  expect(runSpan(calls, root, 0)).toBe(200_004);
});
