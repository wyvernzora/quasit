import { expect, test } from "vitest";

import { ceilingError } from "../../../src/task/test-panel/allowances.js";
import { type Planned, testPlan, type Typed } from "../../../src/task/test-panel/run.js";
import type { TestMode } from "../../../src/task/test-panel/modes.js";
import { byTarget, entry, idOf, knownOf, rowsOf, targetOf, task } from "../../support/task-code.js";

const prompt = "id of helpdesk/classify";
const allowed = { allowedVersion: prompt + "-1", maxRequests: "5", maxTokens: "6" };
const allowances = new Map([[prompt, allowed]]);

const planOf = (
  modes: Record<string, TestMode>,
  {
    typed = {},
    name = "helpdesk/triage",
    ...given
  }: Partial<Omit<Planned, "typed">> & { readonly typed?: Partial<Typed>; readonly name?: string } = {},
) =>
  testPlan({
    ...{ task: task(name), rows: rowsOf(name), errors: 0, isStarting: false, ...given },
    typed: {
      ...{ input: "{}", modes: byTarget(modes), mocks: new Map(), allowances, source: undefined },
      ...typed,
    },
  });

const target = (name: string) => {
  const [kind, id, tool] = JSON.parse(idOf(name)) as string[];
  return tool ? { kind, id, tool } : { kind, id };
};

test("the button warns of each live write of a connection, and not of the server's own tools", () => {
  const own = planOf({ "kv/set": "live", "crm/find_contact": "live" });
  expect(own).toMatchObject({
    label: "Run test",
    risk: false,
    warn: false,
    note: "1 live read, 1 prompt task, no live writes.",
  });
  const write = planOf({ "kv/set": "live", "crm/update_contact": "live" });
  expect(write).toMatchObject({ label: "Run test with 1 live write", risk: true, warn: true });
  expect(write.note).toBe("crm/update_contact will change real data.");
});

test("a test names its task, its input, what may be called and what is answered, each target once", () => {
  const recorded = [
    {
      ...{ id: idOf("kv/get"), name: "kv/get", unanswered: 0 },
      answers: [{ input: { key: "1" }, output: { found: true } }, { output: {} }],
    },
  ];
  const plan = planOf(
    { "crm/update_contact": "mocked", "crm/find_contact": "live", "kv/get": "pinned" },
    {
      typed: {
        ...{ input: '{"ticket":1}', mocks: byTarget({ "crm/update_contact": '{"ok":true}' }) },
        source: { name: "run r1", input: {}, recorded },
      },
    },
  );
  const grant = { provider: "lab", model: "small", maxRequests: 5, maxTokens: 6 };
  expect(plan.asked).toEqual({
    root: "id of helpdesk/triage",
    may: { live: [target("crm/find_contact")], modelGrants: [{ taskId: prompt, version: prompt + "-1", ...grant }] },
    given: {
      input: { ticket: 1 },
      answers: [
        { kind: "mock", target: target("crm/update_contact"), output: { ok: true } },
        { kind: "recorded", target: target("kv/get"), input: { key: "1" }, output: { found: true } },
        { kind: "mock", target: target("kv/get"), output: {} },
      ],
    },
  });
  // The task calls it, and so does a task that it calls.
  const twice = planOf({ "helpdesk/classify": "mocked" }).asked;
  expect(twice?.given).toMatchObject({ answers: [{ target: target("helpdesk/classify") }] });
});

test("a tool that is refused stops nothing under the task that has the same name", () => {
  const named = entry("kv/get", "typescript", ["ops/ask"]);
  const tools = [
    { alias: "task", target: { kind: "task" as const, id: named.taskId } },
    { alias: "tool", target: targetOf("kv/get") },
  ];
  const caller = { ...entry("ops/caller", "typescript", []), tools };
  const known = knownOf([caller, named, entry("ops/ask", "inference", [])]);
  const plan = planOf({ "kv/get": "refused" }, { task: caller, rows: rowsOf("", known, caller) });
  expect(plan.offers.map(offer => offer.task.name)).toEqual(["ops/ask"]);
});

test("nothing is sent of what is only under a task that does not run", () => {
  const name = "helpdesk/escalate";
  const plan = planOf({ "helpdesk/route": "mocked", "helpdesk/classify": "mocked" }, { name });
  expect(plan.asked?.given).toMatchObject({ answers: [{ target: target("helpdesk/route") }] });
  expect(planOf({ "helpdesk/route": "mocked" }, { name, typed: { allowances: new Map() } }).offers).toEqual([]);
});

test("what has to be put right first keeps the button off, and says so", () => {
  const live = { "crm/update_contact": "live" } as const;
  const rows = [
    [{ isStarting: true }, "Saving and checking the test."],
    [{ errors: 2, typed: { input: "[]" } }, "Fix the errors first."],
    [{ typed: { input: "[]" } }, "Fix the input first."],
    [{ typed: { allowances: new Map() } }, "Allow the model first."],
    [
      { typed: { allowances: new Map([[prompt, { ...allowed, maxTokens: "" }]]) } },
      "Fix the requests or the tokens first.",
    ],
  ] as const;
  for (const [given, note] of rows) {
    expect(planOf(live, given)).toMatchObject({ disabled: true, note, warn: false });
  }
  const mocked = planOf({ "kv/get": "mocked" }, { typed: { mocks: byTarget({ "kv/get": "3" }) } });
  expect(mocked).toMatchObject({ disabled: true, asked: undefined });
  expect(mocked.mockErrors).toEqual(byTarget({ "kv/get": "Must be a JSON object." }));
});

test("the limits of the task are proposed for its model, else 50 requests and 1,000,000 tokens", () => {
  const proposal = (limitsText: string, options = '{"model":"lab/small/2"}') =>
    planOf(
      {},
      { task: { ...task("helpdesk/classify"), limitsText, options }, rows: [], typed: { allowances: new Map() } },
    ).offers.map(({ model, isAllowed, maxRequests, maxTokens }) => [model, isAllowed, maxRequests, maxTokens]);
  expect(proposal("{}")).toEqual([["lab/small/2", false, "50", "1000000"]]);
  expect(proposal('{"maxModelRequests":3,"maxTokens":900}')).toEqual([["lab/small/2", false, "3", "900"]]);
  // The check of the test tells what is wrong with such a model.
  expect(proposal("{}", '{"model":"small"}')).toEqual([]);
});

test("an edit of a prompt task leaves the ceilings as they are typed, and ends the consent", () => {
  const edited = { ...task("helpdesk/classify"), versionId: "another", limitsText: '{"maxTokens":900}' };
  const [offer] = planOf({}, { task: edited, rows: [] }).offers;
  expect(offer).toMatchObject({ isAllowed: false, maxRequests: "5", maxTokens: "6" });
  expect(offer?.grant).toBeUndefined();
});

test("what is no ceiling says what is wrong with it", () => {
  const whole = "Must be a whole number from 1.";
  const rows = [
    ...[
      ["1", undefined],
      ["9007199254740991", undefined],
      ["9007199254740992", "Must be at most 9007199254740991."],
    ],
    ...[
      ["0", whole],
      ["1.5", whole],
      ["", whole],
    ],
  ];
  expect(rows.map(([text = ""]) => ceilingError(text))).toEqual(rows.map(([, error]) => error));
});
