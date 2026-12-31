import { expect, it } from "vitest";

import { spendByHour, type SpendSample } from "../../../../dist/durable/history/tree/spend.js";

const start = Date.parse("2026-12-27T09:00:00.000Z");
const hour = 3_600_000;

const sample = (attempt: number, more: Partial<SpendSample> = {}): SpendSample => ({
  execution: { kind: "run", id: "run-1" },
  path: "0",
  attempt,
  at: start,
  usedTokens: 10,
  ...more,
});

it("puts each request in the one UTC hour that it was made in", () => {
  const samples = [sample(2, { at: start + hour }), sample(0), sample(1, { at: start + hour - 1 })];
  expect(spendByHour(samples)).toEqual([
    { from: start, requests: 2, tokens: 20, complete: true },
    { from: start + hour, requests: 1, tokens: 10, complete: true },
  ]);
});

it("tells apart the requests of other executions and invocations", () => {
  const poll = { kind: "poll", id: "run-1" } as const;
  const fork = { kind: "run", id: "run-2" } as const;
  const samples = [
    sample(0),
    sample(0, { execution: poll }),
    sample(0, { execution: fork }),
    sample(0, { path: "0/0" }),
  ];
  expect(spendByHour(samples)).toEqual([{ from: start, requests: 4, tokens: 40, complete: true }]);
});

it("keeps a use of zero apart from one that nobody knows", () => {
  const unknown: SpendSample = { execution: { kind: "run", id: "run-1" }, path: "0", attempt: 1, at: start };
  expect(spendByHour([sample(0, { usedTokens: 0 })])).toEqual([
    { from: start, requests: 1, tokens: 0, complete: true },
  ]);
  expect(spendByHour([unknown])).toEqual([{ from: start, requests: 1, complete: false }]);
  expect(spendByHour([sample(0), unknown])).toEqual([{ from: start, requests: 2, tokens: 10, complete: false }]);
  expect(spendByHour([unknown, sample(1)])).toEqual([{ from: start, requests: 1, tokens: 10, complete: true }]);
});

it("counts a request once in its first hour when its samples disagree, as incomplete", () => {
  const once = [{ from: start, requests: 1, tokens: 10, complete: false }];
  expect(spendByHour([sample(0), sample(0, { at: start + hour }), sample(0)])).toEqual(once);
  expect(spendByHour([sample(0), sample(0, { usedTokens: 11 }), sample(0)])).toEqual(once);
});
