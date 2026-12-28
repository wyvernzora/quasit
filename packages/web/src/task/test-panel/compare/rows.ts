import type { RunAnswer } from "../../../api/client.js";
import { pathCeiling } from "../call-paths.js";

import { callsOf, missing, same } from "./calls.js";
import { changedInput } from "./input.js";

/** A test as the comparison reads it: its run, and the targets pinned when it started. */
export interface Compared {
  readonly answer: RunAnswer;
  readonly pinned: ReadonlySet<string>;
}

/** A row of the comparison: what it names, what each test shows, and whether they differ. */
export interface CompareRow {
  readonly key: string;
  readonly a: string;
  readonly b: string;
  readonly differs: boolean;
}

/**
 * Two tests side by side, as the design compares them: a row per input value that differs, then a row per call that
 * either made, matched by path and position, a call one test did not make showing that it was not called. At most
 * as many rows as the call paths are listed, saying when there were more; and the summary in the design's words.
 */
export function compareTests(a: Compared, b: Compared) {
  const changed = changedInput(a.answer, b.answer);
  const show = (value: unknown) => (value === undefined ? "" : JSON.stringify(value));
  const inputs = changed.map(({ path, left, right }) => ({
    key: "Input " + path,
    a: show(left),
    b: show(right),
    differs: true,
  }));
  const callsA = callsOf(a);
  const callsB = callsOf(b);
  const calls = [...new Set([...callsA.keys(), ...callsB.keys()])].map(id => {
    const callA = callsA.get(id);
    const callB = callsB.get(id);
    const key = (callA ?? callB)?.label ?? "";
    return { key, a: callA?.text ?? missing, b: callB?.text ?? missing, differs: !same(callA, callB) };
  });
  const rows = [...inputs, ...calls];
  const root = calls[0];
  const answered = calls.filter(row => row.differs).length;
  const result = !root?.differs ? "The result is the same." : "The result changed: " + root.a + " → " + root.b + ".";
  const summary =
    changed.length === 1
      ? "Only " + String(changed[0]?.path) + " changed in the input. " + result
      : changed.length
        ? String(changed.length) + " input values changed, so this can’t show which one mattered."
        : "Same input. " + (answered ? String(answered) + " calls answered differently." : "Nothing changed.");
  return { rows: rows.slice(0, pathCeiling), cut: rows.length > pathCeiling, summary };
}
