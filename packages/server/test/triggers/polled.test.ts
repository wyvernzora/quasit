import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { codes, inMemoryTriggerStore, type JsonObject, QuasitError, type TriggerStore } from "@quasit/core";

import { fakeTimers, gate, named, stateKey, triggerFiles, triggerServer } from "../support/trigger-workspace.js";

const history = vi.hoisted(() => ({
  creates: [] as string[],
  appends: [] as string[],
  /** Called as each run's header is written, before the run is admitted. */
  onCreate: undefined as (() => void) | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryRunStore() {
      const store = actual.inMemoryRunStore();
      return {
        ...store,
        create(header: Parameters<typeof store.create>[0]) {
          history.creates.push(header.task);
          history.onCreate?.();
          return store.create(header);
        },
        append(runId: string, event: Parameters<typeof store.append>[1]) {
          history.appends.push(runId);
          return store.append(runId, event);
        },
      };
    },
  };
});

beforeEach(() => {
  history.creates = [];
  history.appends = [];
  history.onCreate = undefined;
});

const minute = 60000;
const every = (extra = "") => triggerFiles({ flow: `[{ source: claim, every: 60${extra} }]` });

/** Answer each call with the next output, then with an empty poll. */
function sequence(...outputs: (JsonObject | (() => JsonObject))[]) {
  return () => {
    const next = outputs.shift() ?? { items: [] };
    return typeof next === "function" ? next() : next;
  };
}

test("an empty poll creates and appends nothing in history, across several ticks", async () => {
  fakeTimers();
  const t = await triggerServer(every(), { handlers: { claim: () => ({ items: [] }) } });
  await t.until(() => t.sets.length === 1);
  for (let tick = 2; tick <= 4; tick++) {
    await vi.advanceTimersByTimeAsync(minute);
    await t.until(() => t.sets.length === tick);
  }
  expect(t.calls("claim")).toBe(4);
  expect(t.calls("flow")).toBe(0);
  expect(history.creates).toEqual([]);
  expect(history.appends).toEqual([]);
  expect(t.entries).toEqual([]);
});

test("a poll of three items starts one recorded run with all three, and the poll leaves no record", async () => {
  const items = ["a", { id: 2 }, [3]];
  let stored = -1;
  const t = await triggerServer(every(), {
    handlers: { claim: sequence({ items, cursor: "c1" }) },
    log(entry) {
      if (entry.msg === "run started") {
        stored = t.sets.length;
      }
    },
  });
  await t.until(() => t.count("run finished") === 1);
  // The cursor was stored when the poll returned, before the run started.
  expect(stored).toBe(1);
  const runId = String(t.entries[0]?.runId);
  expect(t.entries).toEqual([
    { level: "info", msg: "run started", ...named("flow#claim"), runId },
    { level: "info", msg: "run finished", ...named("flow#claim"), runId, outcome: "succeeded" },
  ]);
  expect(t.inputs.flow).toEqual([{ items }]);
  expect(history.creates).toEqual(["flow"]);
  expect(new Set(history.appends)).toEqual(new Set([runId]));
  const trace = await t.server.engine.runs.read(runId);
  expect(trace?.events[0]).toMatchObject({ type: "started", name: "flow", input: { value: { items } } });
});

test("a run that outlasts two intervals skips both ticks without polling, and the next tick polls again", async () => {
  fakeTimers();
  const run = gate();
  const t = await triggerServer(every(), {
    handlers: { claim: sequence({ items: [1] }), flow: (_, signal) => run.hold(signal) },
  });
  await t.until(() => t.calls("flow") === 1);
  for (const skipped of [1, 2]) {
    await vi.advanceTimersByTimeAsync(minute);
    await t.until(() => t.count("tick skipped") === skipped);
  }
  expect(t.entries.filter(entry => entry.msg === "tick skipped")).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "running" },
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "running" },
  ]);
  expect(t.calls("claim")).toBe(1);
  expect(t.gets()).toBe(1);
  expect(t.count("run started")).toBe(1);
  run.release();
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  expect(t.count("tick skipped")).toBe(2);
});

test("a tick after a poll returns items and before their run is admitted is skipped as polling", async () => {
  fakeTimers();
  history.onCreate = () => {
    history.onCreate = undefined;
    vi.advanceTimersByTime(minute);
  };
  const t = await triggerServer(every(", overlap: true"), { handlers: { claim: sequence({ items: [1] }) } });
  await t.until(() => t.count("run finished") === 1);
  expect(t.entries.map(entry => entry.msg)).toEqual(["tick skipped", "run started", "run finished"]);
  expect(t.entries[0]).toMatchObject({ reason: "polling" });
  expect(t.gets()).toBe(1);
});

test("with overlap the next poll starts a second run while the first is still active", async () => {
  fakeTimers();
  const runs = [gate(), gate()];
  const t = await triggerServer(every(", overlap: true"), {
    handlers: {
      claim: () => ({ items: [1] }),
      flow: (_, signal) => runs[t.calls("flow") - 1]?.hold(signal) ?? {},
    },
  });
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("flow") === 2);
  expect(t.count("run started")).toBe(2);
  expect(t.count("run finished")).toBe(0);
  expect(t.count("tick skipped")).toBe(0);
});

test.each([false, true])("a poll that outlasts its interval is never doubled, with overlap %s", async overlap => {
  fakeTimers();
  const poll = gate();
  const t = await triggerServer(every(", overlap: " + String(overlap)), {
    handlers: { claim: (_, signal) => (t.calls("claim") === 1 ? poll.hold(signal) : { items: [] }) },
  });
  await t.until(() => t.calls("claim") === 1);
  for (const skipped of [1, 2]) {
    await vi.advanceTimersByTimeAsync(minute);
    await t.until(() => t.count("tick skipped") === skipped);
  }
  expect(t.entries).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "polling" },
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "polling" },
  ]);
  expect(t.gets()).toBe(1);
  poll.release({ items: [] });
  await t.until(() => t.sets.length === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
});

test("each poll gets the cursor stored last, and a poll without a cursor keeps the previous one", async () => {
  fakeTimers();
  const claim = sequence({ items: [], cursor: "c1" }, { items: [] }, { items: [], cursor: { page: 3 } });
  const t = await triggerServer(every(", with: { leaseSeconds: 600 }"), { handlers: { claim } });
  for (let tick = 1; tick <= 4; tick++) {
    if (tick > 1) {
      await vi.advanceTimersByTimeAsync(minute);
    }
    await t.until(() => t.sets.length === tick);
  }
  const settings = { leaseSeconds: 600 };
  expect(t.inputs.claim).toEqual([
    { settings },
    { settings, cursor: "c1" },
    { settings, cursor: "c1" },
    { settings, cursor: { page: 3 } },
  ]);
  expect(Object.keys(t.inputs.claim?.[0] ?? {})).toEqual(["settings"]);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: { page: 3 }, polledAt: Date.now() });
});

test("a null cursor replaces the stored one and reaches the next poll as null", async () => {
  fakeTimers();
  const claim = sequence({ items: [], cursor: "c1" }, { items: [], cursor: null }, { items: [] });
  const t = await triggerServer(every(), { handlers: { claim } });
  for (let tick = 1; tick <= 3; tick++) {
    if (tick > 1) {
      await vi.advanceTimersByTimeAsync(minute);
    }
    await t.until(() => t.sets.length === tick);
  }
  expect(t.inputs.claim).toEqual([{ settings: {} }, { settings: {}, cursor: "c1" }, { settings: {}, cursor: null }]);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: null, polledAt: Date.now() });
});

test.each([
  [
    "the source throws",
    () => {
      throw new QuasitError(codes.unavailable, "Down");
    },
    codes.unavailable,
  ],
  ["the source returns no items array", () => ({ cursor: "c2" }), codes.invalid],
])("when %s the poll fails, keeps the cursor, starts no run and the next tick polls", async (_, failure, code) => {
  fakeTimers();
  const claim = sequence({ items: [], cursor: "c1" }, failure, { items: [] });
  const t = await triggerServer(every(), { handlers: { claim } });
  await t.until(() => t.sets.length === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("poll failed") === 1);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: "c1", polledAt: Date.now(), error: code });
  expect(t.entries).toEqual([{ level: "error", msg: "poll failed", ...named("flow#claim"), error: code }]);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.sets.length === 3);
  expect(t.inputs.claim?.[2]).toEqual({ settings: {}, cursor: "c1" });
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: "c1", polledAt: Date.now() });
  expect(t.calls("flow")).toBe(0);
  expect(history.creates).toEqual([]);
});

test("a run that fails logs its code and frees the trigger for the next tick", async () => {
  fakeTimers();
  const flow = sequence(() => {
    throw new QuasitError(codes.tool, "Failed");
  });
  const t = await triggerServer(every(), { handlers: { claim: () => ({ items: [1] }), flow } });
  await t.until(() => t.count("run finished") === 1);
  const runId = String(t.entries[0]?.runId);
  expect(t.entries[1]).toEqual({ level: "error", msg: "run finished", ...named("flow#claim"), runId, outcome: "tool" });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 2);
  expect(t.entries.at(-1)).toMatchObject({ msg: "run finished", outcome: "succeeded" });
  expect(t.count("tick skipped")).toBe(0);
});

test("a run refused after the workflow is deleted gives back the cursor, so every later poll gets it again", async () => {
  fakeTimers();
  let polls = 0;
  const t = await triggerServer(every(), {
    handlers: { claim: () => ({ items: [++polls], cursor: "c" + String(polls) }) },
  });
  await t.until(() => t.count("run finished") === 1);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  for (const refused of [1, 2, 3]) {
    await vi.advanceTimersByTimeAsync(minute);
    await t.until(() => t.count("run refused") === refused);
    await t.until(() => t.sets.length === 1 + 2 * refused);
  }
  expect(t.inputs.claim?.map(input => input.cursor)).toEqual([undefined, "c1", "c1", "c1"]);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: "c1", polledAt: Date.now() });
  expect(t.entries.slice(2).map(entry => [entry.msg, entry.error])).toEqual([
    ["run refused", codes.unavailable],
    ["run refused", codes.unavailable],
    ["run refused", codes.unavailable],
  ]);
});

test("a run refused after the first ever poll leaves no cursor in trigger state", async () => {
  const files = triggerFiles({ flow: "[{ source: claim, every: 60 }]" });
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { maxBytes: 5 }\n";
  const t = await triggerServer(files, {
    handlers: { claim: () => ({ items: ["more than five bytes"], cursor: "c1" }) },
  });
  await t.until(() => t.sets.length === 2);
  expect(t.entries).toMatchObject([{ msg: "run refused", error: codes.limit }]);
  expect(Object.keys((await t.states.get(stateKey("flow#claim"))) ?? {})).toEqual(["polledAt"]);
});

test("an admitted run that fails keeps the cursor its poll returned", async () => {
  fakeTimers();
  const flow = sequence(() => {
    throw new QuasitError(codes.tool, "Failed");
  });
  const claim = sequence({ items: [1], cursor: "c1" }, { items: [] });
  const t = await triggerServer(every(), { handlers: { claim, flow } });
  await t.until(() => t.count("run finished") === 1);
  expect(t.entries[1]).toMatchObject({ msg: "run finished", outcome: codes.tool });
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: "c1", polledAt: Date.now() });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  expect(t.inputs.claim?.[1]).toEqual({ settings: {}, cursor: "c1" });
});

test("a cursor that cannot be given back ends the tick as a failed poll, and the next tick polls", async () => {
  fakeTimers();
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  const states = inMemoryTriggerStore();
  let writes = 0;
  const store: TriggerStore = {
    get: id => states.get(id),
    set(id, state) {
      if (++writes === 2) {
        return Promise.reject(new Error("Disk full"));
      }
      return states.set(id, state);
    },
  };
  const files = triggerFiles({ flow: "[{ source: claim, every: 60 }]" });
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { maxBytes: 5 }\n";
  const t = await triggerServer(files, { store, handlers: { claim: () => ({ items: ["more than five bytes"] }) } });
  await t.until(() => t.count("poll failed") === 1);
  expect(t.entries).toMatchObject([
    { msg: "run refused", error: codes.limit },
    { level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.internal },
  ]);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  await setImmediate();
  expect(unhandled).not.toHaveBeenCalled();
});

test("the first tick is at start, the next one interval later, and none after close", async () => {
  fakeTimers();
  const t = await triggerServer(every(), { handlers: { claim: () => ({ items: [] }) } });
  const start = Date.now();
  expect(t.gets()).toBe(0);
  await t.until(() => t.sets.length === 1);
  expect(t.gets()).toBe(1);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ polledAt: start });
  await vi.advanceTimersByTimeAsync(minute - 1);
  expect(t.gets()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(t.gets()).toBe(2);
  await t.until(() => t.sets.length === 2);
  const closing = t.server.close({ graceMs: 0 });
  await vi.advanceTimersByTimeAsync(10 * minute);
  await closing;
  expect(t.gets()).toBe(2);
  expect(vi.getTimerCount()).toBe(0);
});

test("a close in the turn that opened the server polls nothing", async () => {
  const t = await triggerServer(every(), { handlers: { claim: () => ({ items: [1] }) } });
  await t.server.close({ graceMs: 0 });
  // A zero-delay timer set now fires after one the scheduler set earlier, so a first tick left armed has run.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(t.gets()).toBe(0);
  expect(t.calls("claim")).toBe(0);
  expect(t.entries).toEqual([]);
});

test("a poll in flight at close is cancelled even if its source ignores the abort, and shutdown succeeds", async () => {
  const late = Promise.withResolvers<JsonObject>();
  const t = await triggerServer(every(), { handlers: { claim: () => late.promise } });
  await t.until(() => t.calls("claim") === 1);
  let closed = false;
  const closing = t.server.close({ graceMs: minute }).then(() => (closed = true));
  await t.until(() => t.count("poll cancelled") === 1);
  await setImmediate();
  // Shutdown still waits for the source's execution to stop.
  expect(closed).toBe(false);
  late.resolve({ items: ["a"], cursor: "c1" });
  await expect(closing).resolves.toBe(true);
  expect(t.entries).toEqual([{ level: "info", msg: "poll cancelled", ...named("flow#claim") }]);
  expect(await t.states.get(stateKey("flow#claim"))).toBeUndefined();
  expect(t.calls("flow")).toBe(0);
  expect(history.creates).toEqual([]);
});

test("close aborts a cooperative source's signal, and the cancelled poll records no error", async () => {
  fakeTimers();
  const poll = gate();
  const signals: AbortSignal[] = [];
  const claim = (_: JsonObject, signal: AbortSignal) => {
    signals.push(signal);
    return signals.length === 1 ? { items: [], cursor: "c1" } : poll.hold(signal);
  };
  const t = await triggerServer(every(), { handlers: { claim } });
  await t.until(() => t.sets.length === 1);
  const polledAt = Date.now();
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  expect(signals[1]?.aborted).toBe(false);
  await t.server.close({ graceMs: minute });
  expect(signals[1]?.aborted).toBe(true);
  expect(t.entries).toEqual([{ level: "info", msg: "poll cancelled", ...named("flow#claim") }]);
  expect(await t.states.get(stateKey("flow#claim"))).toEqual({ cursor: "c1", polledAt });
});

test("close waits until a tick in flight has written its state and logged its outcome", async () => {
  const writing = Promise.withResolvers<undefined>();
  const written = Promise.withResolvers<undefined>();
  const states = inMemoryTriggerStore();
  const store: TriggerStore = {
    get: id => states.get(id),
    async set(id, state) {
      writing.resolve(undefined);
      await written.promise;
      await states.set(id, state);
    },
  };
  const t = await triggerServer(every(), { store, handlers: { claim: () => ({ items: ["a"], cursor: "c1" }) } });
  // The poll has returned its items before close, and the tick is still writing its state.
  await writing.promise;
  let closed = false;
  const closing = t.server.close({ graceMs: minute }).then(() => (closed = true));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(closed).toBe(false);
  written.resolve(undefined);
  await closing;
  expect(t.entries.map(entry => entry.msg)).toEqual(["run refused"]);
  expect(t.entries[0]).toMatchObject({ error: codes.closed });
  expect(Object.keys((await states.get(stateKey("flow#claim"))) ?? {})).toEqual(["polledAt"]);
});

test("close resolves only after a run that ends during shutdown has logged its outcome", async () => {
  const run = gate();
  const t = await triggerServer(every(), {
    handlers: { claim: sequence({ items: [1] }), flow: (_, signal) => run.hold(signal) },
  });
  await t.until(() => t.calls("flow") === 1);
  const closing = t.server.close({ graceMs: minute });
  run.release();
  await closing;
  expect(t.entries.map(entry => entry.msg)).toEqual(["run started", "run finished"]);
});

test("no tick polls while shutdown waits for a run in flight", async () => {
  fakeTimers();
  const run = gate();
  const t = await triggerServer(every(", overlap: true"), {
    handlers: { claim: sequence({ items: [1] }), flow: (_, signal) => run.hold(signal) },
  });
  await t.until(() => t.calls("flow") === 1);
  const closing = t.server.close({ graceMs: 10 * minute });
  await vi.advanceTimersByTimeAsync(3 * minute);
  expect(t.gets()).toBe(1);
  run.release();
  await closing;
  expect(t.gets()).toBe(1);
  expect(t.calls("claim")).toBe(1);
});

test("workflows on one task and on two tasks keep separate state and schedules", async () => {
  fakeTimers();
  const files = triggerFiles({
    flow: "[{ source: claim, every: 60, with: { name: a } }, { id: slow, source: claim, every: 90, with: { name: b } }]",
    other: "[{ source: claim, every: 60, with: { name: c } }]",
  });
  const polls: Record<string, number> = {};
  const claim = ({ settings }: JsonObject) => {
    const name = (settings as { name: string }).name;
    polls[name] = (polls[name] ?? 0) + 1;
    return { items: [], cursor: name + String(polls[name]) };
  };
  const t = await triggerServer(files, { handlers: { claim } });
  await t.until(() => t.sets.length === 3);
  // Ticks at 60 s for a and c, 90 s for b, 120 s for a and c, 180 s for all three.
  for (const [step, total] of [
    [60, 5],
    [30, 6],
    [30, 8],
    [60, 11],
  ] as const) {
    await vi.advanceTimersByTimeAsync(step * 1000);
    await t.until(() => t.sets.length === total);
  }
  expect(polls).toEqual({ a: 4, b: 3, c: 4 });
  expect(await t.states.get(stateKey("flow#claim"))).toMatchObject({ cursor: "a4" });
  expect(await t.states.get(stateKey("flow#slow", "claim"))).toMatchObject({ cursor: "b3" });
  expect(await t.states.get(stateKey("other#claim"))).toMatchObject({ cursor: "c4" });
  const cursors = (name: string) =>
    t.inputs.claim?.filter(input => (input.settings as JsonObject).name === name).map(input => input.cursor);
  expect(cursors("b")).toEqual([undefined, "b1", "b2"]);
  expect(cursors("a")).toEqual([undefined, "a1", "a2", "a3"]);
});
