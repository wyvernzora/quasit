import { expect, test } from "vitest";

import type { RunCall, ToldRun } from "@quasit/api/internal";

import { compareTests } from "../../../../src/task/test-panel/compare/rows.js";
import { calledAs, toldRun } from "../../../support/told-runs.js";

const found = (given: Partial<RunCall>) => calledAs("0/1", { name: "inbox/find", driver: "mcp", ...given });
const sent = calledAs("0/2", { name: "mail/send", driver: "mcp", output: { ok: true } });
const withheld = calledAs("0/3", { name: "mail/read", driver: "mcp" });

/** A test whose task was given `input`, made these calls and answered `{ sent: true }`. */
const testOf = (input: unknown, children: RunCall[], given: Partial<ToldRun> = {}) =>
  toldRun({}, { tree: { calls: [calledAs("0", { input, output: { sent: true }, children })] }, ...given });

/** What two tests differ in, or are not told to be the same in. */
function marked(one: ToldRun, other: ToldRun) {
  const { rows } = compareTests(one, other);
  return rows.filter(({ mark }) => mark !== undefined).map(row => [row.label, row.one, row.other, row.mark]);
}

test("two tests differ in one input value and one answer, and what is withheld is not counted as the same", () => {
  const one = testOf({ to: "Ada", when: { day: 1 } }, [found({ output: { id: 7 } }), sent, withheld]);
  const other = testOf({ to: "Ada", when: { day: 2 } }, [found({ output: { id: 8 } }), sent, withheld]);
  expect(marked(one, other)).toEqual([
    ["Input when.day", "1", "2", "differs"],
    ["inbox/find", "id: 7", "id: 8", "differs"],
    ["mail/read", "Not told", "Not told", "not told"],
  ]);
  expect(compareTests(one, other).summary).toBe("Only when.day changed in the input. The result is the same.");
  expect(compareTests(one, one).summary).toBe("Same input. The result is the same.");
});

test.each<[string, ToldRun, ToldRun, ReturnType<typeof marked>]>([
  ["a negative zero", testOf({ n: 0 }, []), testOf({ n: -0 }, []), [["Input n", "0", "-0", "differs"]]],
  ["a value one lacks", testOf({}, []), testOf({ n: null }, []), [["Input n", "Not there", "null", "differs"]]],
  ["an input not told", testOf(undefined, []), testOf({ n: 1 }, []), [["Input", "Not told", "n: 1", "not told"]]],
  [
    "each change of a value once",
    testOf({ a: {}, c: { d: 1 } }, []),
    testOf({ a: { b: 1 }, c: [] }, []),
    [
      ["Input a.b", "Not there", "1", "differs"],
      ["Input c", '{"d":1}', "[]", "differs"],
    ],
  ],
  [
    "a key with a dot apart from a nested one",
    testOf({ "a.b": 1, a: { b: 2 } }, []),
    testOf({ "a.b": 3, a: { b: 4 } }, []),
    [
      ['Input "a.b"', "1", "3", "differs"],
      ["Input a.b", "2", "4", "differs"],
    ],
  ],
  [
    "another order of keys",
    testOf({ a: { b: 1, c: 2 } }, []),
    testOf({ a: { c: 2, b: 1 } }, []),
    [["Input a, order of keys", '{"b":1,"c":2}', '{"c":2,"b":1}', "differs"]],
  ],
  [
    "a field in an array of objects",
    testOf({ items: [{ id: 1, text: "a" }] }, []),
    testOf({ items: [{ id: 1, text: "b" }] }, []),
    [["Input items[0].text", '"a"', '"b"', "differs"]],
  ],
  ["a plain value in an array", testOf([1, 2], []), testOf([1, 3], []), [["Input [1]", "2", "3", "differs"]]],
  [
    "an array in an array",
    testOf({ grid: [[1, 2]] }, []),
    testOf({ grid: [[1, 3]] }, []),
    [["Input grid[0][1]", "2", "3", "differs"]],
  ],
  [
    "arrays of another length whole",
    testOf({ items: [1] }, []),
    testOf({ items: [1, 2] }, []),
    [["Input items", "[1]", "[1,2]", "differs"]],
  ],
  [
    "arrays that differ nearly everywhere whole",
    testOf({ items: Array.from({ length: 21 }, () => 1) }, []),
    testOf({ items: Array.from({ length: 21 }, () => 2) }, []),
    [["Input items", "[" + "1,".repeat(20) + "1]", "[" + "2,".repeat(20) + "2]", "differs"]],
  ],
  [
    "an array against an object whole",
    testOf({ items: [1] }, []),
    testOf({ items: { 0: 1 } }, []),
    [["Input items", "[1]", '{"0":1}', "differs"]],
  ],
  [
    "a key with a bracket apart from a place",
    testOf({ "a[0]": 1, a: [2] }, []),
    testOf({ "a[0]": 3, a: [4] }, []),
    [
      ['Input "a[0]"', "1", "3", "differs"],
      ["Input a[0]", "2", "4", "differs"],
    ],
  ],
  [
    "a call that the rest of a cut run may have",
    testOf({}, [], { incomplete: ["limit"] }),
    testOf({}, [sent]),
    [["mail/send", "Not told", "ok: true", "not told"]],
  ],
  [
    "a second call of the same tool",
    testOf({}, [sent]),
    testOf({}, [sent, found({ name: "mail/send", status: "failed", error: "tool", errorText: "busy" })]),
    [["mail/send (2)", "Not called", "Failed: tool: busy", "differs"]],
  ],
  [
    "answers that read alike in brief",
    testOf({}, [found({ output: { mail: { id: 7 } } })]),
    testOf({}, [found({ output: { mail: { id: 8 } } })]),
    [["inbox/find", "mail.id: 7", "mail.id: 8", "differs"]],
  ],
])("a comparison shows %s", (_what, one, other, rows) => {
  expect(marked(one, other)).toEqual(rows);
});

const internal = { status: "failed", error: "internal" } as const;
const tool = { status: "failed", error: "tool" } as const;

test.each<[string, Partial<RunCall>, Partial<RunCall>, ReturnType<typeof marked>]>([
  ["two without a text", internal, internal, [["inbox/find", "Failed: internal", "Failed: internal", "not told"]]],
  ["another code", internal, tool, [["inbox/find", "Failed: internal", "Failed: tool", "differs"]]],
  [
    "a text beside none",
    { ...tool, errorText: "busy" },
    tool,
    [["inbox/find", "Failed: tool: busy", "Failed: tool", "not told"]],
  ],
  ["the same text", { ...tool, errorText: "busy" }, { ...tool, errorText: "busy" }, []],
])("failures of a call are compared by their code and their text: %s", (_what, one, other, rows) => {
  expect(marked(testOf({}, [found(one)]), testOf({}, [found(other)]))).toEqual(rows);
});

test("two errors that a task throws are not told to be the same", () => {
  const thrown = toldRun({ status: "failed" }, { tree: { calls: [calledAs("0", { input: {}, ...internal })] } });
  expect(compareTests(thrown, thrown).summary).toBe("Same input. It is not told whether the result is the same.");
});

test("a run that was cancelled once its own call had ended is no run that succeeded", () => {
  const done = testOf({}, []);
  const cancelled = { ...done, run: { ...done.run, status: "cancelled" as const } };
  expect(marked(done, cancelled)).toEqual([
    ["support/route", "sent: true", "Cancelled. Its own call: sent: true", "differs"],
  ]);
});

test("two runs that were stopped once their own call had ended are compared by what stopped them", () => {
  const stopped = (cause: "timeout" | "stopped_unknown") => {
    const done = testOf({}, []);
    return { ...done, run: { ...done.run, status: "failed" as const, cause } };
  };
  const atLimit = "Failed. The run was stopped at its time limit. Its own call: sent: true";
  const byUnknown = "Failed. The run was stopped, and it is not known by what. Its own call: sent: true";
  expect(marked(stopped("timeout"), stopped("timeout"))).toEqual([]);
  expect(marked(stopped("timeout"), stopped("stopped_unknown"))).toEqual([
    ["support/route", atLimit, byUnknown, "not told"],
  ]);
});

test("what stopped a run is shown also where its own call failed", () => {
  const failed = (cause?: "timeout") =>
    toldRun(
      { status: "failed", ...(cause && { cause }) },
      { tree: { calls: [calledAs("0", { input: {}, ...tool, errorText: "busy" })] } },
    );
  const own = "Failed: tool: busy";
  const atLimit = "Failed. The run was stopped at its time limit. Its own call: " + own;
  expect(marked(failed(), failed("timeout"))).toEqual([["support/route", own, atLimit, "differs"]]);
});

test("a test that failed before any call is compared by what is told of why", () => {
  const failed = (cause?: "timeout" | "stopped_unknown") =>
    toldRun({ status: "failed", ...(cause && { cause }) }, { incomplete: ["missing_end"], tree: { calls: [] } });
  const ending = "Failed before its first call";
  const atLimit = ending + ". The run was stopped at its time limit.";
  const input = ["Input", "Not told", "Not told", "not told"];
  expect(marked(failed(), testOf({}, [sent]))).toEqual([
    ["Input", "Not told", "{}", "not told"],
    ["support/route", ending, "sent: true", "differs"],
    ["mail/send", "Not called", "ok: true", "differs"],
  ]);
  expect(marked(failed(), failed("timeout"))).toEqual([input, ["support/route", ending, atLimit, "differs"]]);
  expect(marked(failed("timeout"), failed("stopped_unknown"))).toEqual([
    input,
    ["support/route", atLimit, ending + ". The run was stopped, and it is not known by what.", "not told"],
  ]);
  expect(marked(failed("timeout"), failed("timeout"))).toEqual([
    input,
    ["support/route", atLimit, atLimit, "not told"],
  ]);
  expect(compareTests(failed(), failed()).summary).toBe(
    "It is not told whether the input is the same. It is not told whether the result is the same.",
  );
});

test("a call is known by the ID of its target and not by its name", () => {
  const caller = (id: string, name: string) =>
    testOf({}, [calledAs("0/1", { name, target: { kind: "task", id }, output: { ok: true } })]);
  expect(marked(caller("t2", "digest"), caller("t2", "summary"))).toEqual([]);
  expect(marked(caller("t2", "digest"), caller("t3", "digest"))).toEqual([
    ["digest", "ok: true", "Not called", "differs"],
    ["digest", "Not called", "ok: true", "differs"],
  ]);
});
