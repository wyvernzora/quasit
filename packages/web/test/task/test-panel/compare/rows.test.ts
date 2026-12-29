import { expect, test } from "vitest";

import type { RunOutcome } from "@quasit/api";

import type { RunAnswer } from "../../../../src/api/client.js";
import { compareTests } from "../../../../src/task/test-panel/compare/rows.js";
import { type CallSpec, runOf } from "../../../support/test-runs.js";

const triage = (input: Record<string, unknown>, group: string, more: CallSpec[] = []) =>
  runOf([
    { id: "root", name: "triage", at: 0, input, output: { group } },
    { id: "c", parent: "root", name: "helpdesk/classify", mode: "mocked", at: 1, input: {}, output: { category: "x" } },
    { id: "r", parent: "root", name: "helpdesk/route", at: 2, input: {}, output: { group } },
    { id: "k", parent: "r", name: "kv/get", task: false, mode: "live", at: 3, input: {}, output: { found: true } },
    ...more,
  ]);
const ticket = (priority: string, extra: object = {}) => ({ ticket: { id: 1, priority, ...extra }, mode: "quick" });
const pinned = new Set(["helpdesk/classify"]);
const compare = (a: ReturnType<typeof runOf>, b: ReturnType<typeof runOf>) =>
  compareTests({ answer: a, pinned }, { answer: b, pinned: new Set() });

test("one input value changed and the result changed: the summary says which, each row by path", () => {
  const { rows, summary, cut } = compare(triage(ticket("urgent"), "escalations"), triage(ticket("normal"), "billing"));
  expect(summary).toBe(
    'Only ticket.priority changed in the input. The result changed: group: "escalations" → group: "billing".',
  );
  expect(cut).toBe(false);
  expect(rows).toEqual([
    { key: "Input ticket.priority", a: '"urgent"', b: '"normal"', differs: true },
    { key: "triage", a: 'group: "escalations"', b: 'group: "billing"', differs: true },
    // The first test pinned classify, which the server answered as a fixed answer; the second mocked it.
    { key: "classify", a: 'Pinned: category: "x"', b: 'Mocked: category: "x"', differs: false },
    { key: "route", a: 'Live: group: "escalations"', b: 'Live: group: "billing"', differs: true },
    { key: "route › kv/get", a: "Live: found: true", b: "Live: found: true", differs: false },
  ]);
});

test("one input value changed and the result did not", () => {
  expect(compare(triage(ticket("urgent"), "billing"), triage(ticket("normal"), "billing")).summary).toBe(
    "Only ticket.priority changed in the input. The result is the same.",
  );
});

test("several input values changed, an array or an empty object being one value, one on one side empty on the other", () => {
  const { rows, summary } = compare(
    triage(ticket("urgent", { tags: [1, 2], note: {} }), "billing"),
    triage(ticket("urgent", { tags: [2, 1], seen: { by: "me" } }), "billing"),
  );
  expect(summary).toBe("3 input values changed, so this can’t show which one mattered.");
  expect(rows.slice(0, 3)).toEqual([
    { key: "Input ticket.tags", a: "[1,2]", b: "[2,1]", differs: true },
    { key: "Input ticket.note", a: "{}", b: "", differs: true },
    { key: "Input ticket.seen.by", a: "", b: '"me"', differs: true },
  ]);
});

test("a key with a dot in it is told apart from a nested key of the same dotted path", () => {
  const { rows, summary } = compare(
    triage({ "a.b": 1, a: { b: 2 } }, "billing"),
    triage({ "a.b": 3, a: { b: 2 } }, "billing"),
  );
  expect(summary).toBe("Only a.b changed in the input. The result is the same.");
  expect(rows[0]).toEqual({ key: "Input a.b", a: "1", b: "3", differs: true });
  expect(rows.filter(row => row.key.startsWith("Input"))).toHaveLength(1);
});

test("with the same input, a call made by one test only is matched by path and position and differs", () => {
  const again = (id: string, at: number): CallSpec => ({
    id,
    parent: "r",
    name: "kv/get",
    task: false,
    mode: "live",
    at,
    input: {},
    output: { found: true },
  });
  const { rows, summary } = compare(
    triage(ticket("urgent"), "billing"),
    triage(ticket("urgent"), "billing", [again("k2", 4)]),
  );
  expect(summary).toBe("Same input. 1 calls answered differently.");
  expect(rows.at(-1)).toEqual({
    key: "route › kv/get",
    a: "Not called",
    b: "Live: found: true",
    differs: true,
  });
  expect(rows.filter(row => row.key === "route › kv/get").map(row => row.differs)).toEqual([false, true]);
});

test("a target called at two paths is matched by its path, whichever of its calls started first", () => {
  const classify = (id: string, parent: string, at: number, category: string): CallSpec => ({
    id,
    parent,
    name: "helpdesk/classify",
    mode: "mocked",
    at,
    input: {},
    output: { category },
  });
  const route = (at: number): CallSpec => ({
    id: "r",
    parent: "root",
    name: "helpdesk/route",
    at,
    input: {},
  });
  const root: CallSpec = { id: "root", name: "triage", at: 0, input: {} };
  // The first test asks classify itself before route asks it; the second lets route ask it first.
  const first = runOf([root, classify("c1", "root", 1, "x"), route(2), classify("c2", "r", 3, "y")]);
  const second = runOf([root, route(1), classify("c2", "r", 2, "y"), classify("c1", "root", 3, "x")]);
  const { rows, summary } = compareTests({ answer: first, pinned: new Set() }, { answer: second, pinned: new Set() });
  expect(summary).toBe("Same input. Nothing changed.");
  expect(rows.map(({ key, a, b, differs }) => [key, a, b, differs])).toEqual([
    ["triage", "", "", false],
    ["classify", 'Mocked: category: "x"', 'Mocked: category: "x"', false],
    ["route", "Live", "Live", false],
    ["route › classify", 'Mocked: category: "y"', 'Mocked: category: "y"', false],
  ]);
});

test("with the same input and the same answers nothing changed, the order of an object's keys not counting", () => {
  const { rows, summary } = compare(
    triage({ mode: "quick", ticket: { priority: "urgent", id: 1 } }, "billing"),
    triage(ticket("urgent"), "billing"),
  );
  expect(summary).toBe("Same input. Nothing changed.");
  expect(rows.some(row => row.differs)).toBe(false);
});

test("a call that failed shows how, and differs from one that answered", () => {
  const failed = runOf(
    [
      { id: "root", name: "triage", at: 0, input: {}, error: "tool" },
      { id: "c", parent: "root", name: "helpdesk/classify", at: 1, input: {}, error: "invalid" },
    ],
    "failed",
  );
  const { rows } = compare(triage({}, "billing"), failed);
  expect(rows[0]).toEqual({ key: "triage", a: 'group: "billing"', b: "tool", differs: true });
  expect(rows[1]).toMatchObject({ a: 'Pinned: category: "x"', b: "Live: invalid", differs: true });
  const other = runOf(
    [
      { id: "root", name: "triage", at: 0, input: {}, error: "tool" },
      { id: "c", parent: "root", name: "helpdesk/classify", at: 1, input: {}, error: "timeout" },
    ],
    "failed",
  );
  expect(compare(failed, failed).summary).toBe("Same input. Nothing changed.");
  expect(compare(failed, other).rows[1]).toMatchObject({ a: "Live: invalid", b: "Live: timeout", differs: true });
});

// A test of triage that failed with `error` before its first call.
const prefailed = (error: string, status: RunOutcome = "failed"): RunAnswer => ({
  run: { runId: "7f3a9c2e-0000-4000-8000-000000000000", task: "triage", startedAt: 0, status, origin: "request" },
  events: [{ type: "ended", at: 1, status, error }],
});

test("a test that failed before any call compares by its outcome, in the root call's row named by the task", () => {
  const other = compare(prefailed("a cycle of tasks"), prefailed("no such task"));
  expect(other.rows).toEqual([
    {
      key: "triage",
      a: "The run ended with a cycle of tasks before its first call.",
      b: "The run ended with no such task before its first call.",
      differs: true,
    },
  ]);
  expect(other.summary).toBe("Same input. 1 calls answered differently.");
  expect(compare(prefailed("a cycle of tasks"), prefailed("a cycle of tasks", "cancelled")).rows[0]?.differs).toBe(
    true,
  );
  const same = compare(prefailed("a cycle of tasks"), prefailed("a cycle of tasks"));
  expect(same.summary).toBe("Same input. Nothing changed.");
  expect(same.rows.map(row => row.differs)).toEqual([false]);
  const ran = compare(triage({}, "billing"), prefailed("a cycle of tasks"));
  expect(ran.rows[0]).toEqual({
    key: "triage",
    a: 'group: "billing"',
    b: "The run ended with a cycle of tasks before its first call.",
    differs: true,
  });
  expect(ran.rows[1]).toMatchObject({ key: "classify", b: "Not called", differs: true });
});

test("a call that has not finished differs from one that finished with nothing to show", () => {
  const ended = runOf([
    { id: "root", name: "triage", at: 0, input: {}, output: {} },
    { id: "k", parent: "root", name: "kv/get", task: false, at: 1, input: {} },
  ]);
  const unfinished = { ...ended, events: ended.events.filter(event => event.type !== "finished" || event.at !== 2) };
  expect(compare(ended, unfinished).rows[1]).toMatchObject({ key: "kv/get", differs: true });
});

test("a call that answered with nothing to show reads its mode alone, as the result tree draws it", () => {
  const empty = runOf([
    { id: "root", name: "triage", at: 0, input: {}, output: {} },
    { id: "k", parent: "root", name: "kv/get", task: false, mode: "live", at: 1, input: {} },
    { id: "s", parent: "root", name: "kv/set", task: false, mode: "mocked", at: 2, input: {}, output: {} },
  ]);
  expect(compare(empty, empty).rows.slice(1)).toEqual([
    { key: "kv/get", a: "Live", b: "Live", differs: false },
    // An empty object is an output to show, as the result tree shows it.
    { key: "kv/set", a: "Mocked: {}", b: "Mocked: {}", differs: false },
  ]);
});

test("at most 300 rows are drawn, and the comparison says when there were more", () => {
  const many = (input: Record<string, unknown>) =>
    runOf([
      { id: "root", name: "t", at: 0, input, output: {} },
      ...Array.from({ length: 299 }, (_, at) => ({
        id: "c" + String(at),
        parent: "root",
        name: "kv/get",
        task: false,
        at: at + 1,
        input: {},
        output: {},
      })),
    ]);
  const values = Object.fromEntries(Array.from({ length: 5 }, (_, at) => ["v" + String(at), at]));
  const shown = compare(many({}), many(values));
  expect(shown.rows).toHaveLength(300);
  expect(shown.cut).toBe(true);
  expect(compare(many({}), many({})).cut).toBe(false);
});
