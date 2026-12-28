import { expect, test } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import type { TestMode } from "../../../src/task/test-panel/modes.js";
import { jsonObject } from "../../../src/task/test-panel/json-object.js";
import { readStatus, testPlan } from "../../../src/task/test-panel/run.js";
import { refusalText } from "../../../src/task/test-panel/store.js";
import { callPaths } from "../../../src/task/test-panel/call-paths.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { chainRows, contracts, rowsOf } from "../../support/task-code.js";

const rows = rowsOf("helpdesk/triage");
const plan = (modes: Record<string, TestMode>, more: Partial<Parameters<typeof testPlan>[0]> = {}) =>
  testPlan({
    task: "helpdesk/triage",
    rows,
    modes: new Map(Object.entries(modes)),
    mocks: new Map(),
    input: "{}",
    errors: 0,
    starting: false,
    contracts: "read",
    check: "read",
    recorded: new Map(),
    source: undefined,
    ...more,
  });
const map = (entries: Record<string, string>) => new Map(Object.entries(entries));

test("the input and a mocked answer must be JSON objects, refused in the form's words", () => {
  expect(jsonObject('{"a":1}')).toEqual({ value: { a: 1 } });
  expect(jsonObject("[1]")).toEqual({ error: "Must be a JSON object." });
  expect(jsonObject("3")).toEqual({ error: "Must be a JSON object." });
  expect(jsonObject("null")).toEqual({ error: "Must be a JSON object." });
  expect(jsonObject("{")).toEqual({ error: "Not valid JSON." });
});

test("with no live tools the button runs plainly and says nothing leaves Quasit", () => {
  expect(plan({})).toMatchObject({ label: "Run test", risk: false, disabled: false, warn: false });
  expect(plan({}).note).toBe("No live calls outside Quasit.");
});

test("live reads are counted in the note, one or several", () => {
  expect(plan({ "kv/get": "live" }).note).toBe("1 live read, no live writes.");
  const reads = rows.map(row => (row.node.target === "kv/set" ? { ...row, writes: false } : row));
  expect(plan({ "kv/get": "live", "kv/set": "live" }, { rows: reads }).note).toBe("2 live reads, no live writes.");
});

test("each live write names its target once, and the button warns of how many", () => {
  const one = plan({ "kv/get": "live", "crm/update_contact": "live" });
  expect(one).toMatchObject({ label: "Run test with 1 live write", risk: true, warn: true });
  expect(one.note).toBe("crm/update_contact will change real data.");
  const two = plan({ "kv/set": "live", "crm/update_contact": "live" });
  expect(two.label).toBe("Run test with 2 live writes");
  expect(two.note).toBe("kv/set, crm/update_contact will change real data.");
});

test("a tool under a task that does not run is not live, nor counted as a write", () => {
  const under = rowsOf("helpdesk/escalate");
  const mocked = testPlan({
    task: "helpdesk/escalate",
    rows: under,
    modes: new Map([["helpdesk/route", "mocked"]]),
    mocks: new Map(),
    input: "{}",
    errors: 0,
    starting: false,
    contracts: "read",
    check: "read",
    recorded: new Map(),
    source: undefined,
  });
  expect(mocked.body?.test.answers).toEqual({ "helpdesk/route": [{ output: {} }] });
});

test("a mocked target is sent its answer also where its only rows are under a task that does not run", () => {
  const under = (mocks: Record<string, string>) =>
    plan(
      { "helpdesk/route": "mocked", "helpdesk/classify": "mocked" },
      { task: "helpdesk/escalate", rows: rowsOf("helpdesk/escalate"), mocks: map(mocks) },
    );
  expect(under({ "helpdesk/classify": '{"category":"billing"}' }).body?.test.answers).toEqual({
    "helpdesk/route": [{ output: {} }],
    "helpdesk/classify": [{ output: { category: "billing" } }],
  });
  // An answer that cannot be sent would leave its target to run by a path that is not listed, so it stops the test.
  const unsendable = under({ "helpdesk/classify": "{" });
  expect(unsendable).toMatchObject({ disabled: true, note: "Fix the input first." });
  expect(unsendable.body).toBeUndefined();
});

test("errors in the strip, a bad input or answer, or a test being started keep the button from running", () => {
  const live = { "kv/set": "live" } as const;
  expect(plan(live, { errors: 2 })).toMatchObject({ disabled: true, note: "Fix the errors first.", warn: false });
  expect(plan(live, { input: "[]" })).toMatchObject({
    disabled: true,
    note: "Fix the input first.",
    inputError: "Must be a JSON object.",
    warn: false,
  });
  const badMock = plan({ "kv/get": "mocked" }, { mocks: map({ "kv/get": "{" }) });
  expect(badMock).toMatchObject({
    disabled: true,
    note: "Fix the input first.",
  });
  expect([...badMock.mockErrors]).toEqual([["kv/get", "Not valid JSON."]]);
  expect(plan(live, { errors: 1, input: "[]" }).note).toBe("Fix the errors first.");
  expect(plan(live, { starting: true })).toMatchObject({ disabled: true, note: "kv/set will change real data." });
});

test("the request names the task, its input, the live tools and an answer for each mocked target", () => {
  const sent = plan(
    { "helpdesk/classify": "mocked", "kv/get": "live", "kv/set": "live", "crm/update_contact": "mocked" },
    { input: '{"ticket":1}', mocks: map({ "helpdesk/classify": '{"category":"billing"}' }) },
  );
  expect(sent.body).toEqual({
    task: "helpdesk/triage",
    input: { ticket: 1 },
    test: {
      live: ["kv/get", "kv/set"],
      answers: {
        "helpdesk/classify": [{ output: { category: "billing" } }],
        "crm/update_contact": [{ output: {} }],
      },
    },
  });
  expect(plan({}, { input: "x" }).body).toBeUndefined();
});

test("a refusal reads in the console's words; no answer says that a test may have started", () => {
  expect(refusalText(new ApiError(400, "invalid", "Unknown tool at /test/live/0"), "helpdesk/triage")).toBe(
    "The server refused this: invalid: Unknown tool at /test/live/0",
  );
  expect(refusalText(new DOMException("The operation timed out.", "TimeoutError"), "helpdesk/triage")).toBe(
    "The server did not answer, so a run of triage may have started: look for it in Runs.",
  );
});

test("a target named as a member of every object is sent, refused or accepted as any other", () => {
  const odd = rowsOf("odd/outer");
  const named = (text: string) =>
    new Map([
      ["__proto__", text],
      ["constructor", text],
    ]);
  const modes = new Map([
    ["__proto__", "mocked"],
    ["constructor", "mocked"],
  ] as const);
  const oddPlan = (mocks: ReadonlyMap<string, string>) =>
    testPlan({
      task: "odd/outer",
      rows: odd,
      modes,
      mocks,
      input: "{}",
      errors: 0,
      starting: false,
      contracts: "read",
      check: "read",
      recorded: new Map(),
      source: undefined,
    });
  const sent = oddPlan(named('{"a":1}'));
  expect(JSON.parse(JSON.stringify(sent.body?.test.answers))).toEqual(
    JSON.parse('{"__proto__":[{"output":{"a":1}}],"constructor":[{"output":{"a":1}}]}'),
  );
  expect(sent.mockErrors.get("constructor")).toBeUndefined();
  expect(sent.disabled).toBe(false);
  for (const target of ["__proto__", "constructor"]) {
    const refused = oddPlan(new Map(named("{}")).set(target, "{"));
    expect(refused.disabled, target).toBe(true);
    expect([...refused.mockErrors], target).toEqual([[target, "Not valid JSON."]]);
  }
});

test("nothing is sent until the contracts are read and, for a task with a path, the check is", () => {
  const live = { "kv/set": "live" } as const;
  const off = (more: Partial<Parameters<typeof testPlan>[0]>) => {
    const unread = plan(live, more);
    expect(unread).toMatchObject({ disabled: true, warn: false, body: undefined });
    return unread.note;
  };
  expect(off({ contracts: "reading" })).toBe("Reading the tools it may call.");
  expect(off({ contracts: "failed" })).toBe("The tools it may call could not be read.");
  expect(off({ check: "reading" })).toBe("Reading the check.");
  expect(off({ check: "failed" })).toBe("The check could not be read.");
  expect(off({ check: "draft reading" })).toBe("Reading the draft.");
  expect(off({ check: "draft failed" })).toBe("The draft could not be read.");
  expect(off({ check: "draft unsaved" })).toBe("The draft could not be saved.");
  expect(off({ check: "draft saving" })).toBe("Saving the draft.");
  expect(off({ contracts: "reading", check: "failed" })).toBe("Reading the tools it may call.");
  expect(plan(live)).toMatchObject({ disabled: false, note: "kv/set will change real data.", retry: undefined });
  expect(plan(live).body).toBeDefined();
});

test("a draft that could not be read or saved offers Try again once the tools it may call are read", () => {
  expect(plan({}, { check: "draft failed" }).retry).toBe("draft failed");
  expect(plan({}, { check: "draft unsaved" }).retry).toBe("draft unsaved");
  expect(plan({}, { check: "draft saving" }).retry).toBeUndefined();
  expect(plan({}, { check: "failed" }).retry).toBeUndefined();
  expect(plan({}, { check: "draft failed", contracts: "reading" }).retry).toBeUndefined();
});

test("a read stands read once it has an answer, failed once it has only a failure, and reading until then", () => {
  expect(readStatus({})).toBe("reading");
  expect(readStatus({ error: "Failed to fetch" })).toBe("failed");
  expect(readStatus({ data: { tools: [] } })).toBe("read");
  expect(readStatus({ data: { tools: [] }, error: "Failed to fetch" })).toBe("read");
});

test("a tool set live whose only rows are under a task that does not run is not sent as live", () => {
  const entry = (name: string, targets: string[]): TaskEntry => ({
    name,
    driver: "typescript",
    description: "",
    path: "tasks/" + name,
    tools: targets.map(target => ({ alias: target.replace("/", "_"), target })),
  });
  const outer = entry("nest/outer", ["nest/inner"]);
  const all = [outer, entry("nest/inner", ["kv/set"])];
  const nested = plan(
    { "nest/inner": "mocked", "kv/set": "live" },
    { task: "nest/outer", rows: callPaths(outer, all, contracts, []).rows },
  );
  expect(nested.body?.test.live).toEqual([]);
  expect(nested).toMatchObject({ label: "Run test", risk: false, note: "No live calls outside Quasit." });
});

const recorded = new Map([
  ["helpdesk/classify", [{ output: { category: "billing" } }]],
  [
    "kv/get",
    [
      { input: { key: "1" }, output: { found: true } },
      { input: { key: "2" }, output: { found: false } },
    ],
  ],
]);

test("a pinned target is sent the answers its run recorded, and never as live", () => {
  const sent = plan(
    { "helpdesk/classify": "pinned", "kv/get": "pinned", "kv/set": "live" },
    { recorded, source: undefined },
  );
  expect(sent.disabled).toBe(false);
  expect(sent.body?.test).toEqual({
    live: ["kv/set"],
    answers: {
      "helpdesk/classify": [{ output: { category: "billing" } }],
      "kv/get": [
        { input: { key: "1" }, output: { found: true } },
        { input: { key: "2" }, output: { found: false } },
      ],
    },
  });
  expect(sent.note).toBe("kv/set will change real data.");
});

test("a pinned target without its answers sends nothing, while its run is read or when it could not be", () => {
  const pinned = { "kv/get": "pinned" } as const;
  for (const [source, note] of [
    ["reading", "Reading the run."],
    ["failed", "The run could not be read."],
    [undefined, "Reading the run."],
  ] as const) {
    expect(plan(pinned, { source }), source).toMatchObject({ disabled: true, note, warn: false, body: undefined });
  }
});

test("while a chosen run is not applied nothing is sent, whether or not anything is pinned", () => {
  for (const [source, note] of [
    ["reading", "Reading the run."],
    ["failed", "The run could not be read."],
  ] as const) {
    for (const modes of [{}, { "kv/get": "pinned" }, { "kv/set": "live" }] as const) {
      expect(plan(modes, { source, recorded }), source).toMatchObject({ disabled: true, note, body: undefined });
    }
  }
  // Once it is applied, or when none was chosen, the plan is what the panel holds.
  expect(plan({}, { source: undefined })).toMatchObject({ disabled: false, note: "No live calls outside Quasit." });
});

test("under a task pinned by input the rows are sent as under a task that runs; under one fixed answer only answers are", () => {
  const modes = { "chain/mid": "pinned", "chain/leaf": "mocked" } as const;
  const mid = [
    { input: { a: 1 }, output: { m: 1 } },
    { input: { a: 2 }, output: { m: 2 } },
  ];
  const more = { task: "chain/root", rows: chainRows, mocks: map({ "chain/leaf": '{"text":"mocked"}' }) };
  const byInput = plan(modes, { ...more, recorded: new Map([["chain/mid", mid]]) });
  expect(byInput.body?.test.answers).toEqual({ "chain/mid": mid, "chain/leaf": [{ output: { text: "mocked" } }] });
  // The rows are capped, so a target under an answered task may still be reached by a path that is not listed.
  const leaf = [{ output: { text: "recorded" } }];
  const fixed = { "chain/mid": [{ output: { m: 1 } }], "chain/leaf": leaf };
  const pinned = { "chain/mid": "pinned", "chain/leaf": "pinned" } as const;
  expect(plan(pinned, { ...more, recorded: new Map(Object.entries(fixed)) }).body?.test.answers).toEqual(fixed);
  expect(plan(modes, { ...more, recorded: new Map([["chain/mid", fixed["chain/mid"]]]) }).body?.test.answers).toEqual({
    "chain/mid": fixed["chain/mid"],
    "chain/leaf": [{ output: { text: "mocked" } }],
  });
});
