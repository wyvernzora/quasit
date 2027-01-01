import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/core";

import { judge } from "../../../../src/saved/activate/decide/judgement.js";
import { authorityMoves } from "../../../../src/saved/activate/effect/access.js";
import type { SavedConnection, SavedWorkflow } from "../../../../src/saved/activate/settings/form.js";
import type { ObjectId } from "../../../../src/saved/identity/ids.js";
import { httpConnection, scheduledWorkflow, settingsOf } from "../../../support/saved/operating.js";
import { callOf, type GivenTask, taskCall, toolCall } from "../../../support/saved/selections.js";
import { situation } from "../../../support/saved/situations.js";

type Tasks = Readonly<Record<string, GivenTask>>;

const auth = { header: "authorization", secret: "token", account: "team" };
const mail = httpConnection("mail", { auth, tools: ["send"] });
/** What a workflow hands to its task, and what a poll gets from its source. */
const items = { type: "object", properties: { items: { type: "array" } } } as const;
const tasks: Tasks = {
  report: { input: items, tools: [taskCall("helper")] },
  helper: {},
  notify: { input: items, tools: [toolCall("mail", "send")] },
  poll: { output: items },
};

interface Side {
  readonly workflow?: Partial<Omit<SavedWorkflow, "id">>;
  readonly tasks?: Tasks;
  readonly mail?: Partial<SavedConnection>;
  readonly held?: readonly string[];
}

/** One enabled workflow that starts `report`, unless another task is given. */
const side = ({ workflow: { taskId = "report", ...given } = {}, tasks: present = tasks, ...beside }: Side) =>
  situation(
    settingsOf({
      workflows: [scheduledWorkflow("w1", taskId, given)],
      connections: [{ ...mail, ...beside.mail }],
    }),
    present,
    beside.held ?? ["token"],
  );

const move = (action: boolean, timer: boolean) => [{ workflowId: "w1", isNew: false, retired: false, action, timer }];

const hourly = { kind: "schedule", cron: "0 * * * *", timezone: "UTC" } as const;
const read = toolCall("mail", "read", {}, "reading");
const notify = { workflow: { taskId: "notify" } };
const polling = (everyMs = 60_000) => ({
  workflow: { producer: { kind: "poll", taskId: "poll", everyMs, settings: {} } as const },
});
const without = (name: string): Tasks => Object.fromEntries(Object.entries(tasks).filter(([id]) => id !== name));

test.each<[string, Side, Side, ReturnType<typeof move> | []]>([
  ["nothing", {}, {}, []],
  ["another name", {}, { workflow: { name: "renamed", folder: "reports" } }, []],
  [
    "a helper's new body",
    {},
    { tasks: { ...tasks, helper: { source: "export default () => 2;" } } },
    move(true, false),
  ],
  ["an unrelated task that is gone", {}, { tasks: without("poll") }, []],
  ["a switch off", {}, { workflow: { enabled: false } }, move(false, true)],
  ["another task", {}, notify, move(true, true)],
  ["another time", {}, { workflow: { producer: hourly } }, move(true, true)],
  ["another interval", polling(), polling(120_000), move(true, true)],
  ["another input", {}, { workflow: { input: { at: "noon" } } }, move(true, false)],
  ["another name of its connection", notify, { ...notify, mail: { name: "post" } }, move(true, false)],
  ["another account", notify, { ...notify, mail: { auth: { ...auth, account: "other" } } }, move(true, false)],
  ["another secret", notify, { ...notify, mail: { auth: { ...auth, secret: "next" } }, held: ["next"] }, []],
  ["a tool that it does not call", notify, { ...notify, mail: { tools: ["read", "send"] } }, []],
])("%s moves no more than its own counters", (_, before, after, moves) => {
  expect(judge(side(before), side(after)).moves).toEqual(moves);
});

const unknownTask = (id: string) => ({ code: "unknown_task", kind: "task", id });

test("a workflow is blocked while its task or its poll source is gone, and counts both ways", () => {
  const whole = side(polling());
  const gone = (name: string) => side({ ...polling(), tasks: without(name) });
  for (const name of ["report", "poll"]) {
    const lost = judge(whole, gone(name));
    expect(lost).toMatchObject({ moves: move(true, false), unchecked: [] });
    expect(lost.broken).toEqual([{ ...unknownTask(name), workflowId: "w1" }]);
    expect(lost.blocked).toEqual([{ workflowId: "w1", blockers: [unknownTask(name)] }]);
    const repaired = judge(gone(name), whole);
    expect(repaired).toMatchObject({ moves: move(true, false), broken: [], blocked: [] });
    expect(repaired.unchecked).toMatchObject([{ workflowId: "w1" }]);
  }
});

test("a workflow that stays blocked breaks nothing, but not for another reason", () => {
  const beside = (given: Side) => side({ tasks: without("report"), ...given });
  expect(judge(beside({}), beside({ workflow: { name: "renamed" } }))).toMatchObject({ broken: [], unchecked: [] });
  expect(judge(beside({}), side({ tasks: without("helper") })).broken).toMatchObject([unknownTask("helper")]);
  // Another time or another way to start the same is no reason to hold an old fault against it.
  const { broken, blocked } = judge(beside({}), beside({ workflow: { overlap: true, producer: hourly } }));
  expect({ broken, blocked }).toMatchObject({ broken: [], blocked: [{ blockers: [unknownTask("report")] }] });
  const both = { ...notify, tasks: { ...tasks, notify: { input: items, tools: [read, toolCall("mail", "send")] } } };
  const granted = (tool: string) => side({ ...both, mail: { tools: [tool] } });
  expect(judge(granted("read"), granted("send")).broken).toMatchObject([{ code: "no_grant", tool: "read" }]);
});

const lost = callOf({ kind: "builtin", id: "gone" as ObjectId }, {}, "gone");

test.each<[string, Side]>([
  ["unprepared_task", { tasks: { ...tasks, notify: { ...tasks.notify, source: "export default (: => ;" } } }],
  ["broken_link", { tasks: { ...tasks, notify: { ...tasks.notify, tools: [toolCall("mail", "send"), lost] } } }],
  ["ambiguous_name", { tasks: { ...tasks, "post/one": {}, "other/one": {} }, mail: { name: "post" } }],
])("nothing else waits unchecked behind %s, which can end without a change", (code, blocked) => {
  const poll = { kind: "poll", taskId: "poll", everyMs: 60_000, settings: { a: 1, b: 2 } } as const;
  const waiting = (given: Side = {}) =>
    side({
      ...blocked,
      mail: { ...blocked.mail, ...given.mail },
      workflow: { taskId: "notify", producer: poll, input: { a: 1, b: 2 }, ...given.workflow },
    });
  const elsewhere: Side[] = [
    { mail: { address: "https://other.example.test/" } },
    { mail: { tools: ["send", "read"], name: "other" } },
    { workflow: { input: { b: 2, a: 1 } } },
    { workflow: { producer: { ...poll, settings: { b: 2, a: 1 } } } },
  ];
  for (const given of elsewhere) {
    expect(judge(waiting(), waiting(given)).broken).toContainEqual(expect.objectContaining({ code, workflowId: "w1" }));
  }
  for (const given of [{}, { workflow: { producer: { ...poll, everyMs: 120_000 } } }]) {
    expect(judge(waiting(), waiting(given))).toMatchObject({ broken: [], blocked: [{ workflowId: "w1" }] });
  }
  const failing = (given: Partial<SavedConnection> = {}) => {
    const connections = [{ ...mail, ...blocked.mail, ...given }];
    return situation(settingsOf({ server: { failureTaskId: "notify" }, connections }), blocked.tasks ?? tasks, [
      "token",
    ]);
  };
  expect(judge(failing(), failing()).broken).toEqual([]);
  const renamed = judge(failing(), failing({ name: "other" })).broken;
  expect(renamed).toContainEqual(expect.objectContaining({ code, workflowId: null }));
});

test.each<[string, Side, { readonly code: string; readonly tool?: string }]>([
  ["whose account nobody knows", { mail: { auth: { ...auth, account: null } } }, { code: "unknown_account" }],
  ["without a value for its secret", { held: [] }, { code: "missing_secret" }],
  ["that does not grant the tool", { mail: { tools: ["read"] } }, { code: "no_grant", tool: "send" }],
])("a workflow on a connection %s is blocked", (_, given, fault) => {
  const { broken, moves } = judge(side(notify), side({ ...notify, ...given }));
  expect(broken).toEqual([{ ...fault, kind: "connection", id: "mail", workflowId: "w1" }]);
  expect(moves).toEqual(move(true, false));
});

test("only what is reached anew has to be checked", () => {
  const unchecked = (before: Side, after: Side) =>
    judge(side(before), side(after)).unchecked.map(({ taskIds }) => [...taskIds].sort());
  const off = { workflow: { enabled: false } };
  expect(unchecked(off, {})).toEqual([["helper", "report"]]);
  expect(unchecked({}, notify)).toEqual([["notify"]]);
  expect(unchecked(notify, { ...notify, mail: { address: "https://other.example.test/" } })).toEqual([["notify"]]);
  const same = [{ name: "renamed" }, { overlap: true }, { producer: hourly }, { input: { at: "noon" } }];
  for (const after of [off, ...same.map(workflow => ({ workflow })), { held: ["token", "other"] }]) {
    expect(unchecked({}, after)).toEqual([]);
  }
});

test("an input that the task does not take breaks the workflow", () => {
  const input = { type: "object", properties: { ...items.properties, at: { type: "string" } } };
  const strict = { ...tasks, report: { input } };
  const given = (at: number, taskId = "report") => side({ tasks: strict, workflow: { taskId, input: { at } } });
  const broken = [{ code: "input_refused", kind: "workflow", id: "w1" }];
  expect(judge(side({ tasks: strict }), given(1))).toMatchObject({ broken });
  expect(judge(given(1), given(1))).toMatchObject({ broken: [], blocked: [{ workflowId: "w1" }] });
  expect(judge(given(1), given(2))).toMatchObject({ broken });
  // No input is right for a task that takes no items.
  const without = (at: number) => side({ workflow: { taskId: "helper", input: { at } } });
  expect(judge(without(1), without(2))).toMatchObject({ broken: [], blocked: [{ workflowId: "w1" }] });
  // Another task can take the same input.
  const loose = { ...strict, poll: { input: { ...input, properties: { ...input.properties, at: {} } } } };
  expect(judge(given(1), side({ tasks: loose, workflow: { taskId: "poll", input: { at: 1 } } })).blocked).toEqual([]);
});

test("the failure task breaks as a workflow does", () => {
  const failing = (failureTaskId: string | null, present = tasks) =>
    situation(settingsOf({ server: { failureTaskId } }), present);
  const gone = failing("report", without("report"));
  expect(judge(failing(null), gone).broken).toEqual([{ ...unknownTask("report"), workflowId: null }]);
  const blocked = [{ workflowId: null, blockers: [unknownTask("report")] }];
  expect(judge(gone, gone)).toMatchObject({ broken: [], blocked });
  expect(judge(failing(null), failing("report")).unchecked).toMatchObject([{ workflowId: null }]);
});

const text = { type: "string" };
test.each<[string, JsonObject, boolean]>([
  ["needs something that no notice has", { required: ["impossible"], properties: { impossible: {} } }, false],
  ["takes nothing that every notice has", { properties: { to: text }, additionalProperties: false }, false],
  ["wants a number for a code", { required: ["code"], properties: { code: { type: "number" } } }, false],
  ["waits for another event", { properties: { event: { enum: ["run completed"] } } }, false],
  [
    "wants a code of an event without one",
    { required: ["code"], properties: { code: { const: "timeout" }, event: { const: "run interrupted" } } },
    false,
  ],
  ["takes no member", { maxProperties: 0 }, false],
  ["takes one kind alone", { properties: { event: text, name: text, code: text }, additionalProperties: false }, true],
  ["looks for one code", { required: ["code"], properties: { code: { const: "timeout" } } }, true],
])("a failure task that %s", (_, input, isTaken) => {
  const failing = (failureTaskId: string | null) =>
    situation(settingsOf({ server: { failureTaskId } }), { report: { input: { type: "object", ...input } } });
  const refused = { code: "notices_refused", kind: "task", id: "report", workflowId: null };
  expect(judge(failing(null), failing("report")).broken).toEqual(isTaken ? [] : [refused]);
});

test("an access counts whenever it is another, and is revoked once it is gone", () => {
  const access = (given: Partial<SavedConnection>, held = ["token"]) => side({ mail: given, held });
  const connection = { kind: "connection", subjectId: "mail", isNew: false };
  const grant = (tool: string | null) => ({ kind: "grant", subjectId: JSON.stringify(["mail", tool]) });
  const cases: [Parameters<typeof access>, unknown[]][] = [
    [[{ name: "renamed" }], []],
    [[{ auth: { ...auth, secret: "next" } }, ["next"]], []],
    [[{ address: "https://other.example.test/" }], [{ ...connection, revoked: false }]],
    [[{}, []], [{ ...connection, revoked: true }]],
    [[{ tools: [] }], [{ ...grant("send"), isNew: false, revoked: true }]],
    [
      [{ tools: "all" }],
      [
        { ...grant("send"), isNew: false, revoked: true },
        { ...grant(null), isNew: true, revoked: false },
      ],
    ],
  ];
  for (const [after, moves] of cases) {
    expect(authorityMoves(access({}), access(...after))).toEqual(moves);
  }
});
