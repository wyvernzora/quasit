import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/core";

import { judge } from "../../../../src/saved/activate/decide/judgement.js";
import { authorityMoves } from "../../../../src/saved/activate/effect/access.js";
import type { SavedConnection, SavedAutomation } from "../../../../src/saved/activate/settings/form.js";
import type { ObjectId } from "../../../../src/saved/identity/ids.js";
import { httpConnection, scheduledAutomation, settingsOf } from "../../../support/saved/operating.js";
import { callOf, type GivenTask, taskCall, toolCall } from "../../../support/saved/selections.js";
import { situation } from "../../../support/saved/situations.js";

type Tasks = Readonly<Record<string, GivenTask>>;

const auth = { header: "authorization", secret: "token", account: "team" };
const mail = httpConnection("mail", { auth, tools: ["send"] });
/** What an automation hands to its task, and what a poll gets from its source. */
const items = { type: "object", properties: { items: { type: "array" } } } as const;
const tasks: Tasks = {
  report: { input: items, tools: [taskCall("helper")] },
  helper: {},
  notify: { input: items, tools: [toolCall("mail", "send")] },
  poll: { output: items },
};

interface Side {
  readonly automation?: Partial<Omit<SavedAutomation, "id">>;
  readonly tasks?: Tasks;
  readonly mail?: Partial<SavedConnection>;
  readonly held?: readonly string[];
}

/** One enabled automation that starts `report`, unless another task is given. */
const side = ({ automation: { taskId = "report", ...given } = {}, tasks: present = tasks, ...beside }: Side) =>
  situation(
    settingsOf({
      automations: [scheduledAutomation("w1", taskId, given)],
      connections: [{ ...mail, ...beside.mail }],
    }),
    present,
    beside.held ?? ["token"],
  );

const move = (action: boolean, timer: boolean) => [{ automationId: "w1", isNew: false, retired: false, action, timer }];

const hourly = { kind: "schedule", cron: "0 * * * *", timezone: "UTC" } as const;
const read = toolCall("mail", "read", {}, "reading");
const notify = { automation: { taskId: "notify" } };
const polling = (everyMs = 60_000) => ({
  automation: { producer: { kind: "poll", taskId: "poll", everyMs, settings: {} } as const },
});
const without = (name: string): Tasks => Object.fromEntries(Object.entries(tasks).filter(([id]) => id !== name));

test.each<[string, Side, Side, ReturnType<typeof move> | []]>([
  ["nothing", {}, {}, []],
  ["another name", {}, { automation: { name: "renamed", setId: "reports" } }, []],
  [
    "a helper's new body",
    {},
    { tasks: { ...tasks, helper: { source: "export default () => 2;" } } },
    move(true, false),
  ],
  ["an unrelated task that is gone", {}, { tasks: without("poll") }, []],
  ["a switch off", {}, { automation: { enabled: false } }, move(false, true)],
  ["another task", {}, notify, move(true, true)],
  ["another time", {}, { automation: { producer: hourly } }, move(true, true)],
  ["another interval", polling(), polling(120_000), move(true, true)],
  ["another input", {}, { automation: { input: { at: "noon" } } }, move(true, false)],
  ["another name of its connection", notify, { ...notify, mail: { name: "post" } }, []],
  ["another account", notify, { ...notify, mail: { auth: { ...auth, account: "other" } } }, move(true, false)],
  ["another secret", notify, { ...notify, mail: { auth: { ...auth, secret: "next" } }, held: ["next"] }, []],
  ["a tool that it does not call", notify, { ...notify, mail: { tools: ["read", "send"] } }, []],
])("%s moves no more than its own counters", (_, before, after, moves) => {
  expect(judge(side(before), side(after)).moves).toEqual(moves);
});

const unknownTask = (id: string) => ({ code: "unknown_task", kind: "task", id });

test("an automation is blocked while its task or its poll source is gone, and counts both ways", () => {
  const whole = side(polling());
  const gone = (name: string) => side({ ...polling(), tasks: without(name) });
  for (const name of ["report", "poll"]) {
    const lost = judge(whole, gone(name));
    expect(lost).toMatchObject({ moves: move(true, false), unchecked: [] });
    expect(lost.broken).toEqual([{ ...unknownTask(name), automationId: "w1" }]);
    expect(lost.blocked).toEqual([{ automationId: "w1", blockers: [unknownTask(name)] }]);
    const repaired = judge(gone(name), whole);
    expect(repaired).toMatchObject({ moves: move(true, false), broken: [], blocked: [] });
    expect(repaired.unchecked).toMatchObject([{ automationId: "w1" }]);
  }
});

test("an automation that stays blocked breaks nothing, but not for another reason", () => {
  const beside = (given: Side) => side({ tasks: without("report"), ...given });
  expect(judge(beside({}), beside({ automation: { name: "renamed" } }))).toMatchObject({ broken: [], unchecked: [] });
  expect(judge(beside({}), side({ tasks: without("helper") })).broken).toMatchObject([unknownTask("helper")]);
  // Another time or another way to start the same is no reason to hold an old fault against it.
  const { broken, blocked } = judge(beside({}), beside({ automation: { overlap: true, producer: hourly } }));
  expect({ broken, blocked }).toMatchObject({ broken: [], blocked: [{ blockers: [unknownTask("report")] }] });
  const both = { ...notify, tasks: { ...tasks, notify: { input: items, tools: [read, toolCall("mail", "send")] } } };
  const granted = (tool: string) => side({ ...both, mail: { tools: [tool] } });
  expect(judge(granted("read"), granted("send")).broken).toMatchObject([{ code: "no_grant", tool: "read" }]);
});

const lost = callOf({ kind: "builtin", id: "gone" as ObjectId }, {}, "gone");

test.each<[string, Side]>([
  ["unprepared_task", { tasks: { ...tasks, notify: { ...tasks.notify, source: "export default (: => ;" } } }],
  ["broken_link", { tasks: { ...tasks, notify: { ...tasks.notify, tools: [toolCall("mail", "send"), lost] } } }],
])("nothing else waits unchecked behind %s, which can end without a change", (code, blocked) => {
  const poll = { kind: "poll", taskId: "poll", everyMs: 60_000, settings: { a: 1, b: 2 } } as const;
  const waiting = (given: Side = {}) =>
    side({
      ...blocked,
      mail: { ...blocked.mail, ...given.mail },
      automation: { taskId: "notify", producer: poll, input: { a: 1, b: 2 }, ...given.automation },
    });
  const elsewhere: Side[] = [
    { mail: { address: "https://other.example.test/" } },
    { automation: { input: { b: 2, a: 1 } } },
    { automation: { producer: { ...poll, settings: { b: 2, a: 1 } } } },
  ];
  for (const given of elsewhere) {
    expect(judge(waiting(), waiting(given)).broken).toContainEqual(
      expect.objectContaining({ code, automationId: "w1" }),
    );
  }
  for (const given of [{}, { automation: { producer: { ...poll, everyMs: 120_000 } } }]) {
    expect(judge(waiting(), waiting(given))).toMatchObject({ broken: [], blocked: [{ automationId: "w1" }] });
  }
  const failing = (given: Partial<SavedConnection> = {}) => {
    const connections = [{ ...mail, ...blocked.mail, ...given }];
    return situation(settingsOf({ server: { failureTaskId: "notify" }, connections }), blocked.tasks ?? tasks, [
      "token",
    ]);
  };
  expect(judge(failing(), failing()).broken).toEqual([]);
  const moved = judge(failing(), failing({ address: "https://other.example.test/" })).broken;
  expect(moved).toContainEqual(expect.objectContaining({ code, automationId: null }));
});

test.each<[string, Side, { readonly code: string; readonly tool?: string }]>([
  ["whose account nobody knows", { mail: { auth: { ...auth, account: null } } }, { code: "unknown_account" }],
  ["without a value for its secret", { held: [] }, { code: "missing_secret" }],
  ["that does not grant the tool", { mail: { tools: ["read"] } }, { code: "no_grant", tool: "send" }],
])("an automation on a connection %s is blocked", (_, given, fault) => {
  const { broken, moves } = judge(side(notify), side({ ...notify, ...given }));
  expect(broken).toEqual([{ ...fault, kind: "connection", id: "mail", automationId: "w1" }]);
  expect(moves).toEqual(move(true, false));
});

test("only what is reached anew has to be checked", () => {
  const unchecked = (before: Side, after: Side) =>
    judge(side(before), side(after)).unchecked.map(({ taskIds }) => [...taskIds].sort());
  const off = { automation: { enabled: false } };
  expect(unchecked(off, {})).toEqual([["helper", "report"]]);
  expect(unchecked({}, notify)).toEqual([["notify"]]);
  expect(unchecked(notify, { ...notify, mail: { address: "https://other.example.test/" } })).toEqual([["notify"]]);
  const same = [{ name: "renamed" }, { overlap: true }, { producer: hourly }, { input: { at: "noon" } }];
  for (const after of [off, ...same.map(automation => ({ automation })), { held: ["token", "other"] }]) {
    expect(unchecked({}, after)).toEqual([]);
  }
});

test("an input that the task does not take breaks the automation", () => {
  const input = { type: "object", properties: { ...items.properties, at: { type: "string" } } };
  const strict = { ...tasks, report: { input } };
  const given = (at: number, taskId = "report") => side({ tasks: strict, automation: { taskId, input: { at } } });
  const broken = [{ code: "input_refused", kind: "automation", id: "w1" }];
  expect(judge(side({ tasks: strict }), given(1))).toMatchObject({ broken });
  expect(judge(given(1), given(1))).toMatchObject({ broken: [], blocked: [{ automationId: "w1" }] });
  expect(judge(given(1), given(2))).toMatchObject({ broken });
  // No input is right for a task that takes no items.
  const without = (at: number) => side({ automation: { taskId: "helper", input: { at } } });
  expect(judge(without(1), without(2))).toMatchObject({ broken: [], blocked: [{ automationId: "w1" }] });
  // Another task can take the same input.
  const loose = { ...strict, poll: { input: { ...input, properties: { ...input.properties, at: {} } } } };
  expect(judge(given(1), side({ tasks: loose, automation: { taskId: "poll", input: { at: 1 } } })).blocked).toEqual([]);
});

test("the failure task breaks as an automation does", () => {
  const failing = (failureTaskId: string | null, present = tasks) =>
    situation(settingsOf({ server: { failureTaskId } }), present);
  const gone = failing("report", without("report"));
  expect(judge(failing(null), gone).broken).toEqual([{ ...unknownTask("report"), automationId: null }]);
  const blocked = [{ automationId: null, blockers: [unknownTask("report")] }];
  expect(judge(gone, gone)).toMatchObject({ broken: [], blocked });
  expect(judge(failing(null), failing("report")).unchecked).toMatchObject([{ automationId: null }]);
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
  ["wants the member that an automation had before", { required: ["workflow"], properties: { workflow: text } }, false],
  ["looks for one code", { required: ["code"], properties: { code: { const: "timeout" } } }, true],
])("a failure task that %s", (_, input, isTaken) => {
  const failing = (failureTaskId: string | null, given = input) =>
    situation(settingsOf({ server: { failureTaskId } }), { report: { input: { type: "object", ...given } } });
  const refused = { code: "notices_refused", kind: "task", id: "report", automationId: null };
  const chosen = failing("report");
  expect(judge(failing(null), chosen).broken).toEqual(isTaken ? [] : [refused]);
  // And when it is published while it is the one chosen.
  expect(judge(failing("report", {}), chosen).broken).toEqual(isTaken ? [] : [refused]);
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
