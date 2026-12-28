import type { RunAnswer } from "../../../api/client.js";
import { callName, outcomeLine } from "../../../trace/call-facts.js";
import { pathCeiling } from "../call-paths.js";
import { runError } from "../../../trace/failure.js";
import { shortName } from "../../../tasks/sets.js";
import { modeWord, stoppedLine } from "../outcome.js";
import { type Call, callTree } from "../../../trace/call-tree.js";
import { sameJson } from "../../../workflow/config/conflict.js";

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

/** A cell of a call: the row it is in, what it shows, and how it ended, which two calls are compared by. */
interface Side {
  readonly label: string;
  readonly text: string;
  readonly end: readonly unknown[];
}

/**
 * A test's calls by their path of targets from the root and their position among the calls of the same path, each
 * with that path as the run page names its targets, a task by its last segment; below the root, a call shows its
 * mode, then its output in brief or how it failed, when the result tree's line under the call shows either. A run that failed before any call shows how in the root's row,
 * as its result does, and ended with its status and error.
 */
function callsOf({ answer, pinned }: Compared) {
  const calls = new Map<string, Side>();
  const seen = new Map<string, number>();
  const walk = (call: Call, path: string, label: string, depth: number) => {
    const at = seen.get(path) ?? 0;
    seen.set(path, at + 1);
    const line = outcomeLine(call);
    const text = depth ? modeWord(call, pinned) + (line ? ": " + line : "") : line;
    calls.set(path + "\n" + String(at), {
      label,
      text,
      end: [call.status, call.error, call.errorText, call.output?.value],
    });
    for (const child of call.children) {
      const [inner, named] = depth
        ? [path + " › " + child.name, label + " › " + callName(child)]
        : [child.name, callName(child)];
      walk(child, inner, named, depth + 1);
    }
  };
  const { run, events } = answer;
  const roots = callTree(events, run.status);
  for (const root of roots) {
    walk(root, root.name, callName(root), 0);
  }
  const end = [run.status, runError(events, roots)];
  if (!roots.length) {
    calls.set(run.task + "\n0", { label: shortName(run.task), text: stoppedLine(answer) ?? "", end });
  }
  return calls;
}

const missing = "Not called";

/** Whether two calls ended alike: the same status and the same output or error. */
const same = (x: Side | undefined, y: Side | undefined) => x !== undefined && y !== undefined && sameJson(x.end, y.end);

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
  const [ca, cb] = [callsOf(a), callsOf(b)];
  const calls = [...new Set([...ca.keys(), ...cb.keys()])].map(id => {
    const [x, y] = [ca.get(id), cb.get(id)];
    const key = (x ?? y)?.label ?? "";
    return { key, a: x?.text ?? missing, b: y?.text ?? missing, differs: !same(x, y) };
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
