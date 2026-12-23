import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, inMemoryTriggerStore, QuasitError, type TriggerStore } from "@quasit/core";
import { openServer } from "@quasit/server";

import { fakeInference, serverWorkspace } from "./server-workspace.js";
import { fakeTask, fakeTimers, gate, itemsOutput, triggerFiles, triggerServer } from "./trigger-workspace.js";

const flow = "[{ source: claim, every: 60 }]";

test.each([
  [
    "an unknown source",
    triggerFiles({ flow: "[{ source: claim, every: 60 }, { source: support/missing, every: 60 }]" }),
    "Trigger 1 of flow: Unknown source task support/missing",
  ],
  [
    "a task source without an interval",
    triggerFiles({ flow: "[{ source: claim, every: 60 }, { source: claim }]" }),
    "Trigger 1 of flow: The source task claim needs every",
  ],
  [
    "a source whose output declares no items",
    triggerFiles({ flow }, "{ type: object }"),
    "Trigger 0 of flow: The output schema of claim declares no items array",
  ],
  [
    "a source whose items are not an array",
    triggerFiles({ flow }, "{ type: object, properties: { items: { type: string } } }"),
    "Trigger 0 of flow: The output schema of claim declares no items array",
  ],
  [
    "a workflow whose input declares no items",
    {
      ...triggerFiles({}),
      "workflows/flow/task.yaml": fakeTask("flow", {
        input: "{ type: object, properties: { item: {} } }",
        extra: "triggers: " + flow,
      }),
      "workflows/flow/task.md": "Handle.\n",
    },
    "Trigger 0 of flow: The input schema declares no items property",
  ],
])("start-up fails for %s, naming the workflow and the index", async (_, files, message) => {
  const workspace = await serverWorkspace(files);
  const open = vi.fn(() => Promise.resolve(fakeInference().driver));
  const opened = openServer({ workspace, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toBeInstanceOf(QuasitError);
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message });
  expect(open).not.toHaveBeenCalled();
});

test.each([
  [
    "a missing source and an input without items",
    {
      ...triggerFiles({}),
      "workflows/flow/task.yaml": fakeTask("flow", {
        input: "{ type: object, properties: { item: {} } }",
        extra: "triggers: [{ source: support/missing, every: 60 }]",
      }),
      "workflows/flow/task.md": "Handle.\n",
    },
    "Trigger 0 of flow: Unknown source task support/missing",
  ],
  [
    "a missing source and an ID another trigger has",
    triggerFiles({
      flow: "[{ id: main, source: claim, every: 60 }, { id: main, source: support/missing, every: 60 }]",
    }),
    "Trigger 1 of flow: Unknown source task support/missing",
  ],
])("start-up fails for a trigger with %s with the source's problem", async (_, files, message) => {
  const workspace = await serverWorkspace(files);
  const opened = openServer({
    workspace,
    memory: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message });
});

const minutely = 'with: { cron: "* * * * *" }';

test.each([
  [
    "two triggers on one source without an id",
    "[{ source: claim, every: 60 }, { id: fast, source: claim, every: 5 }, { source: claim, every: 9 }]",
    "Triggers 0 and 2 of flow: Both have the ID flow#claim; give one of them an id",
  ],
  [
    "two schedules without an id",
    `[{ source: schedule, ${minutely} }, { source: schedule, ${minutely} }]`,
    "Triggers 0 and 1 of flow: Both have the ID flow#schedule; give one of them an id",
  ],
  [
    "two triggers with one id",
    `[{ id: main, source: claim, every: 60 }, { id: main, source: schedule, ${minutely} }]`,
    "Triggers 0 and 1 of flow: Both have the ID flow#main; give one of them an id",
  ],
  [
    "an id that is another trigger's source",
    `[{ source: claim, every: 60 }, { id: claim, source: schedule, ${minutely} }]`,
    "Triggers 0 and 1 of flow: Both have the ID flow#claim; give one of them an id",
  ],
])("start-up fails for %s, naming the workflow and both indexes", async (_, triggers, message) => {
  const workspace = await serverWorkspace(triggerFiles({ flow: triggers, other: flow }));
  const open = vi.fn(() => Promise.resolve(fakeInference().driver));
  const opened = openServer({ workspace, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toBeInstanceOf(QuasitError);
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message });
  expect(open).not.toHaveBeenCalled();
});

test("a workspace with valid triggers counts them at start-up", async () => {
  const files = triggerFiles({
    flow: "[{ source: claim, every: 60 }, { id: fast, source: claim, every: 5 }]",
    other: flow,
  });
  const t = await triggerServer(files, { handlers: { claim: () => ({ items: [] }) } });
  expect(t.server.triggers).toBe(3);
  expect(t.server.tasks).toBe(3);
});

test("a host-supplied store keeps the cursor across a restart", async () => {
  const store = inMemoryTriggerStore();
  const files = triggerFiles({ flow });
  const first = await triggerServer(files, { store, handlers: { claim: () => ({ items: [], cursor: "c1" }) } });
  await first.until(() => first.sets.length === 1);
  await first.server.close({ graceMs: 0 });
  expect(await store.get("flow#claim")).toMatchObject({ cursor: "c1" });
  const second = await triggerServer(files, { store, handlers: { claim: () => ({ items: [] }) } });
  await second.until(() => second.sets.length === 1);
  expect(second.inputs.claim).toEqual([{ settings: {}, cursor: "c1" }]);
});

test("reordering a workflow's triggers keeps each trigger's own cursor across a restart", async () => {
  const store = inMemoryTriggerStore();
  const sources = (triggers: string) => ({
    ...triggerFiles({ flow: triggers }),
    "tasks/feed/task.yaml": fakeTask("feed", { output: itemsOutput }),
    "tasks/feed/task.md": "Feed.\n",
  });
  const handlers = { claim: () => ({ items: [], cursor: "claimed" }), feed: () => ({ items: [], cursor: "fed" }) };
  const first = await triggerServer(sources("[{ source: claim, every: 60 }, { source: feed, every: 60 }]"), {
    store,
    handlers,
  });
  await first.until(() => first.sets.length === 2);
  await first.server.close({ graceMs: 0 });
  const second = await triggerServer(sources("[{ source: feed, every: 60 }, { source: claim, every: 60 }]"), {
    store,
    handlers,
  });
  await second.until(() => second.sets.length === 2);
  expect(second.inputs.claim).toEqual([{ settings: {}, cursor: "claimed" }]);
  expect(second.inputs.feed).toEqual([{ settings: {}, cursor: "fed" }]);
});

test("no log line holds an item, a cursor, a setting, an output or an error message", async () => {
  fakeTimers();
  const run = gate();
  const marker = "PRIVATE_MARKER";
  const claims = [
    () => ({ items: [marker, { text: marker }], cursor: marker + "_CURSOR" }),
    () => {
      throw new QuasitError(codes.unavailable, marker + "_ERROR");
    },
    () => ({ cursor: marker + "_SECOND" }),
  ];
  const t = await triggerServer(triggerFiles({ flow: `[{ source: claim, every: 60, with: { token: ${marker} } }]` }), {
    handlers: {
      claim: () => (claims.shift() ?? (() => ({ items: [] })))(),
      flow: (_, signal) => run.hold(signal),
    },
  });
  await t.until(() => t.count("run started") === 1);
  await vi.advanceTimersByTimeAsync(60000);
  await t.until(() => t.count("tick skipped") === 1);
  run.release({ text: marker });
  await t.until(() => t.count("run finished") === 1);
  for (const failed of [1, 2]) {
    await vi.advanceTimersByTimeAsync(60000);
    await t.until(() => t.count("poll failed") === failed);
  }
  expect(t.entries.map(entry => entry.msg)).toEqual([
    "run started",
    "tick skipped",
    "run finished",
    "poll failed",
    "poll failed",
  ]);
  expect(t.inputs.claim?.[0]).toEqual({ settings: { token: marker } });
  expect(JSON.stringify(t.entries)).not.toContain(marker);
});

test("a log sink that throws does not stop the scheduler", async () => {
  fakeTimers();
  const log = () => {
    throw new Error("Sink failed");
  };
  const t = await triggerServer(triggerFiles({ flow }), { log, handlers: { claim: () => ({ items: [1] }) } });
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(60000);
  await t.until(() => t.count("run finished") === 2);
  expect(t.calls("claim")).toBe(2);
  expect(t.calls("flow")).toBe(2);
});

test("a log sink that rejects leaves no unhandled rejection and does not stop the scheduler", async () => {
  fakeTimers();
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  const log = () => Promise.reject(new Error("Sink failed"));
  const t = await triggerServer(triggerFiles({ flow }), { log, handlers: { claim: () => ({ items: [1] }) } });
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(60000);
  await t.until(() => t.count("run finished") === 2);
  await setImmediate();
  expect(unhandled).not.toHaveBeenCalled();
  expect(t.calls("flow")).toBe(2);
});

test("a store that fails to read ends the tick as a failed poll before the source runs", async () => {
  const states = inMemoryTriggerStore();
  const store: TriggerStore = {
    get: () => Promise.reject(new Error("Disk gone")),
    set: (id, state) => states.set(id, state),
  };
  const t = await triggerServer(triggerFiles({ flow }), { store, handlers: { claim: () => ({ items: [1] }) } });
  await t.until(() => t.count("poll failed") === 1);
  expect(t.entries).toEqual([{ level: "error", msg: "poll failed", trigger: "flow#claim", error: codes.internal }]);
  expect(t.calls("claim")).toBe(0);
  expect(await states.get("flow#claim")).toBeUndefined();
});

test("a store that fails ends the tick as a failed poll that starts no run, and the next tick polls", async () => {
  fakeTimers();
  const states = inMemoryTriggerStore();
  let failures = 1;
  const store: TriggerStore = {
    get: id => states.get(id),
    set(id, state) {
      if (failures-- > 0) return Promise.reject(new Error("Disk full"));
      return states.set(id, state);
    },
  };
  const t = await triggerServer(triggerFiles({ flow }), { store, handlers: { claim: () => ({ items: [1] }) } });
  await t.until(() => t.count("poll failed") === 1);
  expect(t.entries).toEqual([{ level: "error", msg: "poll failed", trigger: "flow#claim", error: codes.internal }]);
  expect(t.calls("flow")).toBe(0);
  await vi.advanceTimersByTimeAsync(60000);
  await t.until(() => t.count("run finished") === 1);
  expect(t.calls("claim")).toBe(2);
});
