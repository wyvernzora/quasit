import { expect, test } from "vitest";

import type { TestAnswer } from "@quasit/api";

import { keptAnswers } from "../../../src/task/test-panel/kept.js";
import type { TestMode } from "../../../src/task/test-panel/modes.js";
import { offerable, pinAll, pinnedAnswers, takeSource, unpinAll } from "../../../src/task/test-panel/pins.js";
import { rowsOf } from "../../support/task-code.js";

const rows = rowsOf("helpdesk/triage");
const once = (output: TestAnswer["output"]): TestAnswer[] => [{ output }];
// Every target of triage recorded an answer: the prompt task, the task, a read and two writes.
const recorded = new Map<string, TestAnswer[]>([
  ["helpdesk/classify", once({ category: "billing" })],
  ["helpdesk/route", once({ group: "billing" })],
  ["kv/get", once({ found: true })],
  ["kv/set", once({})],
  ["crm/update_contact", once({ ok: true })],
]);

test("the offer pins the prompt tasks and the reads the run recorded, never a write nor a task that runs code", () => {
  expect(offerable(rows, recorded, new Set())).toEqual(["helpdesk/classify", "kv/get"]);
  expect(offerable(rows, new Map([["kv/set", once({})]]), new Set())).toEqual([]);
});

test("the offer leaves out what was pinned since the run was chosen, whatever its mode is now", () => {
  expect(offerable(rows, recorded, new Set(["kv/get"]))).toEqual(["helpdesk/classify"]);
  expect(offerable(rows, recorded, new Set(["kv/get", "helpdesk/classify"]))).toEqual([]);
});

test("pinning at once replaces a mode set by hand, a mock or a live read, and leaves every other target", () => {
  const modes = new Map<string, TestMode>([
    ["kv/get", "live"],
    ["helpdesk/classify", "mocked"],
    ["kv/set", "mocked"],
  ]);
  const next = pinAll({ modes, pins: new Set() }, offerable(rows, recorded, new Set()));
  expect(Object.fromEntries(next.modes)).toEqual({
    "kv/get": "pinned",
    "helpdesk/classify": "pinned",
    "kv/set": "mocked",
  });
  expect([...next.pins]).toEqual(["helpdesk/classify", "kv/get"]);
});

test("a pinned target is sent its entries, and one with nothing recorded is missing", () => {
  const { answers, missing } = pinnedAnswers(["kv/get", "constructor"], recorded);
  expect(Object.fromEntries(answers)).toEqual({ "kv/get": [{ output: { found: true } }] });
  expect(missing).toBe(true);
  expect(pinnedAnswers(["kv/get"], recorded).missing).toBe(false);
  const odd = new Map([["__proto__", once({ a: 1 })]]);
  expect(pinnedAnswers(["__proto__"], odd).answers.get("__proto__")).toEqual([{ output: { a: 1 } }]);
});

const none = new Map<string, string>();

test("choosing a run takes its input pretty printed, the default modes, no pins, and its answers to mock with", () => {
  const taken = takeSource({ input: { ticket: { id: 1 } }, recorded }, none);
  expect(taken.input).toBe('{\n  "ticket": {\n    "id": 1\n  }\n}');
  expect(taken.modes.size).toBe(0);
  expect(taken.pins.size).toBe(0);
  expect([...taken.mocks.keys()]).toEqual([...recorded.keys()]);
  expect(taken.mocks.get("kv/get")).toBe('{"found":true}');
  expect(takeSource({ input: undefined, recorded: new Map() }, none).input).toBeUndefined();
});

test("choosing a run replaces the answers typed for the targets it recorded only", () => {
  // A target may be named as a member every object inherits.
  const typed = JSON.parse('{"kv/get":"{}","loops/ping":"{\\"a\\":1}","__proto__":"{\\"b\\":2}"}') as Record<
    string,
    string
  >;
  const held = new Map(Object.entries(typed));
  const taken = takeSource({ input: {}, recorded: new Map([["kv/get", once({ found: true })]]) }, held);
  expect([...taken.mocks]).toEqual([
    ["kv/get", '{"found":true}'],
    ["loops/ping", '{"a":1}'],
    ["__proto__", '{"b":2}'],
  ]);
  // Every mode is the default again, so none of them is an answer a reload keeps.
  expect(keptAnswers(taken.mocks, taken.modes)).toEqual({});
});

test("a case's modes are taken with what it pins, and no answer typed for another target as a new test starts", () => {
  const modes = new Map<string, TestMode>([
    ["kv/set", "live"],
    ["kv/get", "pinned"],
  ]);
  const source = { input: {}, recorded: new Map([["kv/get", once({ found: true })]]), modes };
  const taken = takeSource(source, new Map([["crm/put", "{}"]]));
  expect([...taken.modes]).toEqual([...modes]);
  expect([...taken.pins]).toEqual(["kv/get"]);
  expect([...taken.mocks.keys()]).toEqual(["crm/put", "kv/get"]);
  expect(takeSource(source).mocks.has("crm/put")).toBe(false);
});

test("dropping the run sets each pinned target to its default and keeps every other mode", () => {
  const modes = new Map<string, TestMode>([
    ["kv/get", "pinned"],
    ["helpdesk/classify", "mocked"],
    ["kv/set", "live"],
  ]);
  const next = unpinAll({ modes, pins: new Set(["kv/get"]) });
  expect([...next.modes]).toEqual([
    ["helpdesk/classify", "mocked"],
    ["kv/set", "live"],
  ]);
  expect(next.pins.size).toBe(0);
});
