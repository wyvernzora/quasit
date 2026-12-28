import { expect, test, vi } from "vitest";

import { inMemoryTriggerStore, type JsonObject, type TriggerStore } from "@quasit/core";

import { call } from "../support/api-workspace.js";
import { notifying } from "../support/failure-workspace.js";
import { withServer } from "../support/server-workspace.js";
import {
  fakeTask,
  fakeTimers,
  gate,
  itemsOutput,
  named,
  settingsFile,
  settingsOf,
  stateKey,
  triggerFiles,
  triggerServer,
  workflow,
  workflowId,
} from "../support/trigger-workspace.js";

const minute = 60000;

/** The source `claim`, a second source `other`, the task `flow` that takes items and a mode, and a failure task. */
const files = notifying({
  ...triggerFiles({ flow: "[]" }),
  "tasks/other/task.yaml": fakeTask("other", { output: itemsOutput }),
  "tasks/other/task.md": "Claim.\n",
  "tasks/flow/task.yaml": fakeTask("flow", {
    input:
      "{ type: object, properties: { items: { type: array }, mode: { enum: [quick, full] }, note: { type: string } }, required: [items] }",
  }),
});

const claim = (every = 60) => ({ source: "claim", every });
/** A source that hands out one item and the next cursor on each poll. */
const counting = (input: JsonObject) => {
  const at = typeof input.cursor === "number" ? input.cursor : 0;
  return { items: [at], cursor: at + 1 };
};

type Opened = Awaited<ReturnType<typeof triggerServer>>;

/** The IDs and workflows of the runs `GET /runs?workflow=<id>` lists, newest first. */
async function runsOf(t: Opened, id: string) {
  const listed = await call(t.server.apiPort ?? 0, "GET", "/runs?workflow=" + id);
  return (listed.json as { runs: { runId: string; workflow?: JsonObject }[] }).runs;
}

/** Store `workflows` and expect the write to be accepted with nothing broken. */
async function accepted(t: Opened, workflows: JsonObject[]) {
  const answer = await t.put(workflows);
  expect([answer.status, answer.json]).toMatchObject([200, { problems: [] }]);
}

test("a workflow set through the API starts runs with no restart, and each run names it", async () => {
  const t = await triggerServer(files, { api: true, handlers: { claim: counting } });
  expect(t.server.workflows).toBe(0);
  await accepted(t, [workflow("tickets", "flow", claim())]);
  expect(t.server.workflows).toBe(1);
  await t.until(() => t.count("run finished") === 1);
  expect(t.inputs.flow).toEqual([{ items: [0] }]);
  const [run] = await runsOf(t, workflowId("tickets"));
  expect(run?.workflow).toEqual({ id: workflowId("tickets"), name: "tickets" });
});

test("a paused workflow starts nothing and a resumed one starts again, with its cursor", async () => {
  fakeTimers();
  const tickets = workflow("tickets", "flow", claim());
  const t = await triggerServer(files, { api: true, handlers: { claim: counting } });
  await accepted(t, [tickets]);
  await t.until(() => t.count("run finished") === 1);
  await accepted(t, [{ ...tickets, enabled: false }]);
  expect(t.server.workflows).toBe(0);
  await vi.advanceTimersByTimeAsync(3 * minute);
  expect(t.calls("claim")).toBe(1);
  await accepted(t, [tickets]);
  await t.until(() => t.count("run finished") === 2);
  expect(t.inputs.flow).toEqual([{ items: [0] }, { items: [1] }]);
});

test("an interval changed through the API takes effect with no restart and keeps the cursor", async () => {
  fakeTimers();
  const t = await triggerServer(files, { api: true, handlers: { claim: counting } });
  await accepted(t, [workflow("tickets", "flow", claim(3600))]);
  await t.until(() => t.count("run finished") === 1);
  await accepted(t, [workflow("tickets", "flow", claim(60))]);
  // The changed workflow starts again at once, with the cursor its first poll stored.
  await t.until(() => t.count("run finished") === 2);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 3);
  expect(t.inputs.flow).toEqual([{ items: [0] }, { items: [1] }, { items: [2] }]);
});

test("a renamed workflow keeps its cursor, its timer and its poll in flight, and its runs are found by its ID", async () => {
  fakeTimers();
  const id = workflowId("tickets");
  const held = gate();
  const t: Opened = await triggerServer(files, {
    api: true,
    handlers: { claim: (input, signal) => (t.calls("claim") === 2 ? held.hold(signal) : counting(input)) },
  });
  await accepted(t, [workflow("tickets", "flow", claim())]);
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  await accepted(t, [workflow("tickets", "flow", claim(), { name: "tickets-renamed" })]);
  held.release({ items: ["held"], cursor: 5 });
  await t.until(() => t.count("run finished") === 2);
  expect(t.entries.at(-1)).toMatchObject({ msg: "run finished", workflow: id, name: "tickets-renamed" });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 3);
  expect(t.inputs.claim?.map(input => input.cursor)).toEqual([undefined, 1, 5]);
  expect(t.inputs.flow).toEqual([{ items: [0] }, { items: ["held"] }, { items: [5] }]);
  expect((await runsOf(t, id)).map(run => run.workflow)).toEqual([
    { id, name: "tickets-renamed" },
    { id, name: "tickets-renamed" },
    { id, name: "tickets" },
  ]);
});

test.each<[string, JsonObject, JsonObject]>([
  [
    "its trigger's keys in another order",
    workflow("tickets", "flow", { source: "claim", every: 60 }),
    workflow("tickets", "flow", { every: 60, source: "claim" }),
  ],
  [
    "its input's keys in another order",
    workflow("tickets", "flow", claim(), { input: { mode: "quick", note: "n" } }),
    workflow("tickets", "flow", claim(), { input: { note: "n", mode: "quick" } }),
  ],
  [
    "the keys of its settings in another order",
    workflow("tickets", "flow", { ...claim(), with: { a: 1, b: 2 } }),
    workflow("tickets", "flow", { ...claim(), with: { b: 2, a: 1 } }),
  ],
  [
    "its defaults spelled out",
    workflow("tickets", "flow", claim()),
    workflow("tickets", "flow", { ...claim(), overlap: false, with: {} }),
  ],
])("a workflow sent again with %s keeps its timer and its poll in flight", async (_, first, again) => {
  fakeTimers();
  const held = gate();
  const t: Opened = await triggerServer(files, {
    api: true,
    handlers: { claim: (input, signal) => (t.calls("claim") === 2 ? held.hold(signal) : counting(input)) },
  });
  await accepted(t, [first]);
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  await accepted(t, [again]);
  held.release({ items: ["held"], cursor: 5 });
  await t.until(() => t.count("run finished") === 2);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 3);
  expect(t.inputs.claim?.map(input => input.cursor)).toEqual([undefined, 1, 5]);
  expect(t.count("poll cancelled")).toBe(0);
});

test("a failed poll whose workflow is removed while its state is written leaves the state and reports nothing", async () => {
  fakeTimers();
  const inner = inMemoryTriggerStore();
  const hold = {
    armed: false,
    reached: Promise.withResolvers<undefined>(),
    release: Promise.withResolvers<undefined>(),
  };
  const store: TriggerStore = {
    get: key => inner.get(key),
    async set(key, state) {
      if (hold.armed) {
        hold.armed = false;
        hold.reached.resolve(undefined);
        await hold.release.promise;
      }
      return inner.set(key, state);
    },
  };
  const t: Opened = await triggerServer(files, {
    api: true,
    store,
    handlers: {
      claim: () => {
        if (t.calls("claim") === 1) {
          return { items: [], cursor: 1 };
        }
        throw new Error("Down");
      },
    },
  });
  await accepted(t, [workflow("tickets", "flow", claim())]);
  await t.until(() => t.sets.length === 1);
  const before = await inner.get(stateKey("tickets", "claim"));
  hold.armed = true;
  await vi.advanceTimersByTimeAsync(minute);
  await hold.reached.promise;
  await accepted(t, []);
  hold.release.resolve(undefined);
  await t.until(() => t.count("poll cancelled") + t.count("poll failed") === 1);
  expect(t.entries.filter(entry => entry.msg !== "settings stored")).toEqual([
    { level: "info", msg: "poll cancelled", ...named("tickets") },
  ]);
  expect(await inner.get(stateKey("tickets", "claim"))).toEqual(before);
  expect(t.calls("notify")).toBe(0);
});

test("a workflow given another source starts it without the old source's cursor", async () => {
  const t = await triggerServer(files, { api: true, handlers: { claim: counting, other: counting } });
  await accepted(t, [workflow("tickets", "flow", claim())]);
  await t.until(() => t.count("run finished") === 1);
  await accepted(t, [workflow("tickets", "flow", { source: "other", every: 60 })]);
  await t.until(() => t.count("run finished") === 2);
  expect(t.inputs.other).toEqual([{ settings: {} }]);
  expect(await t.states.get(stateKey("tickets", "claim"))).toMatchObject({ cursor: 1 });
  expect(await t.states.get(stateKey("tickets", "other"))).toMatchObject({ cursor: 1 });
});

test("two workflows on one task with different fixed input each start it with their own", async () => {
  const t = await triggerServer(files, { api: true, handlers: { claim: () => ({ items: [1] }) } });
  await accepted(t, [
    workflow("quick", "flow", claim(), { input: { mode: "quick" } }),
    workflow("full", "flow", claim(), { input: { mode: "full" } }),
  ]);
  await t.until(() => t.count("run finished") === 2);
  expect(t.inputs.flow).toEqual(
    expect.arrayContaining([
      { mode: "quick", items: [1] },
      { mode: "full", items: [1] },
    ]),
  );
  for (const [name, mode] of [
    ["quick", "quick"],
    ["full", "full"],
  ]) {
    const [run] = await runsOf(t, workflowId(name ?? ""));
    expect(run?.workflow).toEqual({ id: workflowId(name ?? ""), name });
    const trace = await t.server.engine.runs.read(run?.runId ?? "");
    expect(trace?.events[0]).toMatchObject({ type: "started", input: { value: { mode, items: [1] } } });
  }
});

/** The settings file a server starts with: `broken` names a task the workspace lacks, `sound` works. */
const broken = workflow("broken", "missing", claim());
const sound = workflow("sound", "flow", claim());
const problem = {
  path: "/settings/workflows/0/task",
  code: "unknown_task",
  message: "Unknown task at /settings/workflows/0/task",
};

test("a server started with a broken and a sound workflow comes up, runs the sound one and reports the other once", async () => {
  const t = await triggerServer(
    withServer({ ...files, [settingsFile]: settingsOf([broken, sound]) }, { onFailure: "ops/notify" }),
    {
      api: true,
      handlers: { claim: () => ({ items: [1] }) },
    },
  );
  expect(t.server.workflows).toBe(2);
  await t.until(() => t.count("run finished") === 1 && t.calls("notify") === 1);
  const got = await call(t.server.apiPort ?? 0, "GET", "/settings");
  expect(got.json).toEqual({
    version: 1,
    settings: { workflows: [broken, sound], connections: {}, server: { onFailure: "ops/notify" } },
    problems: [problem],
  });
  expect(t.entries.filter(entry => entry.msg === "workflow broken")).toEqual([
    { level: "error", msg: "workflow broken", ...named("broken"), code: "unknown_task" },
  ]);
  expect(t.inputs.notify).toEqual([{ event: "workflow broken", ...named("broken"), code: "unknown_task" }]);
  // A write that changes the sound workflow and sends the broken one back unchanged is stored and reports nothing again.
  const changed = await t.put([broken, { ...sound, input: { mode: "quick" } }]);
  expect([changed.status, changed.json]).toMatchObject([200, { version: 2, problems: [problem] }]);
  // One that changes what the broken workflow does without fixing it is refused.
  const refused = await t.put([{ ...broken, input: { mode: "quick" } }, sound]);
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message: problem.message }]);
  expect(t.count("workflow broken")).toBe(1);
  expect(t.calls("notify")).toBe(1);
});

test("turning on a disabled workflow that fails the check, with nothing else changed, is refused", async () => {
  const paused = { ...broken, enabled: false };
  const t = await triggerServer({ ...files, [settingsFile]: settingsOf([paused]) }, { api: true });
  expect((await call(t.server.apiPort ?? 0, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
  const refused = await t.put([{ ...paused, enabled: true }]);
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message: problem.message }]);
  expect((await call(t.server.apiPort ?? 0, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
});

test("a document nested too deep to compare is refused before it is stored, alone or sent with another workflow", async () => {
  const t = await triggerServer(files, { api: true, handlers: { claim: counting } });
  let nested: JsonObject = {};
  for (let i = 0; i < 2600; i++) {
    nested = { x: nested };
  }
  const deep = workflow("deep", "flow", { ...claim(), with: nested });
  const before = await call(t.server.apiPort ?? 0, "GET", "/settings");
  const refusal = { code: "invalid", message: "Expected at most 32 levels of nesting in /settings" };
  for (const workflows of [[deep], [deep, workflow("tickets", "flow", claim())]]) {
    const answer = await t.put(workflows);
    expect([answer.status, answer.json]).toEqual([400, refusal]);
  }
  expect((await call(t.server.apiPort ?? 0, "GET", "/settings")).json).toEqual(before.json);
  expect(t.server.workflows).toBe(0);
});
