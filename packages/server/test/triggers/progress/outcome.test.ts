import { expect, test } from "vitest";

import {
  decidePoll,
  type Disposition,
  type PollDecision,
  type PollFacts,
} from "../../../src/triggers/progress/outcome.js";

const now = 1_800_000_000_000;
const batch: PollFacts = {
  result: { kind: "returned", items: [{ id: 1 }], cursor: 501 },
  settled: true,
  availability: { kind: "open" },
  now,
};
const empty: PollFacts = { ...batch, result: { kind: "returned", items: [], cursor: 501 } };
const timedOut: PollFacts = { ...batch, result: { kind: "failed", error: "deadline" } };

const preserve = { kind: "preserve" } as const;

function untouched(disposition: PollDecision["disposition"], occupancy: PollDecision["occupancy"]): PollDecision {
  return {
    disposition,
    cursor: preserve,
    pollTime: preserve,
    target: "none",
    sourceFailure: preserve,
    targetRefusal: preserve,
    occupancy,
  };
}

const pending = untouched("pending", "hold");
const recorded = { kind: "record", at: now } as const;

test("a provisional timeout whose mandatory close fails is interrupted, not failed", () => {
  const provisional: PollFacts = { ...batch, result: { kind: "provisional" }, settled: false };
  const closeFailed = (excluded: boolean, reconciled: boolean): PollFacts => ({
    ...provisional,
    winner: "stop",
    result: { kind: "unknown", excluded, reconciled },
  });
  expect(decidePoll(provisional)).toEqual(pending);
  expect(decidePoll(closeFailed(false, false))).toEqual(pending);
  expect(decidePoll(closeFailed(true, false))).toEqual(pending);
  expect(decidePoll(closeFailed(false, true))).toEqual(pending);
  expect(decidePoll(closeFailed(true, true))).toEqual(untouched("interrupted", "release"));
});

test.each([
  ["stop", "cancelled"],
  ["replacement", "superseded"],
] as const)("a %s that won first closes the poll as %s once it settled", (winner, disposition) => {
  for (const result of [{ kind: "provisional" } as const, timedOut.result, batch.result]) {
    expect(decidePoll({ ...batch, winner, result, settled: false })).toEqual(pending);
    expect(decidePoll({ ...batch, winner, result })).toEqual(untouched(disposition, "release"));
  }
});

test("unresolved checks stay pending after the source settled", () => {
  expect(decidePoll({ ...batch, result: { kind: "provisional" } })).toEqual(pending);
});

test("a checked failure is recorded at once and holds the trigger until the source settled", () => {
  const failed: PollDecision = {
    ...untouched("failed", "hold"),
    pollTime: recorded,
    sourceFailure: { kind: "enter", error: "deadline" },
  };
  expect(decidePoll({ ...timedOut, settled: false })).toEqual(failed);
  expect(decidePoll(timedOut)).toEqual({ ...failed, occupancy: "release" });
});

test.each<Disposition>(["failed", "admitted"])("a late return does not revise a poll committed as %s", committed => {
  expect(decidePoll({ ...batch, committed, settled: false })).toEqual(untouched(committed, "hold"));
  expect(decidePoll({ ...batch, committed })).toEqual(untouched(committed, "release"));
});

test.each<Disposition>(["interrupted", "failed"])(
  "a lost poll committed as %s stops holding the trigger",
  committed => {
    const lost = (excluded: boolean, reconciled: boolean): PollFacts => ({
      ...batch,
      committed,
      result: { kind: "unknown", excluded, reconciled },
      settled: false,
    });
    expect(decidePoll(lost(true, true))).toEqual(untouched(committed, "release"));
    expect(decidePoll(lost(true, false))).toEqual(untouched(committed, "hold"));
    expect(decidePoll(lost(false, true))).toEqual(untouched(committed, "hold"));
  },
);

test("a returned batch waits for the source to settle", () => {
  expect(decidePoll({ ...batch, settled: false })).toEqual(pending);
  expect(decidePoll({ ...empty, settled: false })).toEqual(pending);
});

test("a closed gate is waited for until its limit", () => {
  expect(decidePoll({ ...batch, availability: { kind: "closed", waitUntil: now + 1 } })).toEqual(pending);
  expect(decidePoll({ ...batch, availability: { kind: "closed", waitUntil: now } })).toEqual(
    untouched("superseded", "release"),
  );
});

test("a busy target leaves the trigger's health and progress alone", () => {
  expect(decidePoll({ ...batch, availability: { kind: "busy" } })).toEqual(untouched("busy", "release"));
});

test("a refused target keeps the cursor and clears only the source's failure", () => {
  expect(decidePoll({ ...batch, availability: { kind: "refused", error: "invalid" } })).toEqual({
    ...untouched("refused", "release"),
    pollTime: recorded,
    sourceFailure: { kind: "clear" },
    targetRefusal: { kind: "enter", error: "invalid" },
  });
});

const polledEmpty: PollDecision = {
  ...untouched("empty", "release"),
  cursor: { kind: "replace", cursor: 501 },
  pollTime: recorded,
  sourceFailure: { kind: "clear" },
};

test("an empty poll advances the cursor and leaves a refusal standing", () => {
  expect(decidePoll(empty)).toEqual(polledEmpty);
});

test("an empty poll has nothing to refuse, but waits for a busy target", () => {
  expect(decidePoll({ ...empty, availability: { kind: "refused", error: "invalid" } })).toEqual(polledEmpty);
  expect(decidePoll({ ...empty, availability: { kind: "busy" } })).toEqual(untouched("busy", "release"));
});

test("an admitted batch advances the cursor, starts the target and clears both failures", () => {
  expect(decidePoll(batch)).toEqual({
    ...polledEmpty,
    disposition: "admitted",
    target: "start",
    targetRefusal: { kind: "clear" },
  });
});

test("an omitted cursor keeps the saved one and a null replaces it", () => {
  const items = [1];
  expect(decidePoll({ ...batch, result: { kind: "returned", items } }).cursor).toEqual(preserve);
  expect(decidePoll({ ...batch, result: { kind: "returned", items, cursor: null } }).cursor).toEqual({
    kind: "replace",
    cursor: null,
  });
});
