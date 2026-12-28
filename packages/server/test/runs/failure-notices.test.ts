import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { Cron } from "croner";
import { expect, onTestFinished, test, vi } from "vitest";

import {
  codes,
  type Engine,
  inMemoryTriggerStore,
  type JsonObject,
  QuasitError,
  RunError,
  type RunHandle,
  type RunResult,
  type TriggerStore,
} from "@quasit/core";
import type { LogEntry } from "@quasit/server";

import { failureNotifier, type Notice, serverNotifier } from "../../src/runs/failure-notifier.js";
import { notifyInterrupted } from "../../src/runs/notify-interrupted.js";
import { startScheduler } from "../../src/triggers/scheduler.js";
import { notices, notifying, recorded } from "../support/failure-workspace.js";
import { clocks, scheduled, scheduleServer } from "../support/schedule-workspace.js";
import { put } from "../support/server-workspace.js";
import {
  fakeTask,
  fakeTimers,
  gate,
  named,
  stateKey,
  triggerFiles,
  triggerServer,
  workflowId,
} from "../support/trigger-workspace.js";

const minute = 60000;

const every = (extra = "") => notifying(triggerFiles({ flow: `[{ source: claim, every: 60${extra} }]` }));

/** Answer each call with the next output, then with an empty poll. */
function sequence(...outputs: (JsonObject | (() => JsonObject))[]) {
  return () => {
    const next = outputs.shift() ?? { items: [] };
    return typeof next === "function" ? next() : next;
  };
}

function fail(code: QuasitError["code"], message = "Failed") {
  return () => {
    throw new QuasitError(code, message);
  };
}

test("a failed triggered run starts one run of the failure task with exactly the documented input", async () => {
  fakeTimers();
  const flow = sequence(fail(codes.tool));
  const t = await triggerServer(every(), { handlers: { claim: () => ({ items: [1] }), flow } });
  await t.until(() => t.count("notification sent") === 1);
  const runId = String(t.entries[0]?.runId);
  const [notice] = await recorded(t.server, "ops/notify");
  const sent = { event: "run failed", task: "flow", runId, code: codes.tool, ...named("flow#claim") };
  expect(notice?.input).toStrictEqual(sent);
  expect(notice?.status).toBe("succeeded");
  expect(t.inputs.notify).toStrictEqual([sent]);
  expect(t.entries.slice(1)).toEqual([
    { level: "error", msg: "run finished", ...named("flow#claim"), runId, outcome: codes.tool },
    {
      level: "info",
      msg: "notification sent",
      event: "run failed",
      runId,
      ...named("flow#claim"),
      notificationRunId: notice?.runId,
    },
  ]);
  // The next run succeeds and notifies nothing.
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 2);
  expect(t.entries.at(-1)).toMatchObject({ msg: "run finished", outcome: "succeeded" });
  await t.server.close({ graceMs: minute });
  expect(await notices(t.server)).toHaveLength(1);
  expect(t.count("notification sent")).toBe(1);
});

test("a successful triggered run starts no run of the failure task", async () => {
  const t = await triggerServer(every(), { handlers: { claim: sequence({ items: [1] }) } });
  await t.until(() => t.count("run finished") === 1);
  await t.server.close({ graceMs: minute });
  expect(await notices(t.server)).toEqual([]);
  expect(t.entries.map(entry => entry.msg)).toEqual(["run started", "run finished"]);
});

test("a run that times out notifies once with its code", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date", "performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const held = Promise.withResolvers<JsonObject>();
  const files = every();
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { timeoutMs: 300 }\n";
  const t = await triggerServer(files, {
    handlers: { claim: sequence({ items: [1] }), flow: () => held.promise },
  });
  // Registered after the server's own cleanup, so it runs first and the server can close.
  onTestFinished(() => {
    held.resolve({});
  });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(300);
  await t.until(() => t.count("notification sent") === 1);
  const runId = String(t.entries[0]?.runId);
  const sent = { event: "run failed", task: "flow", runId, code: codes.timeout, ...named("flow#claim") };
  expect(t.inputs.notify).toStrictEqual([sent]);
  expect(await notices(t.server)).toStrictEqual([sent]);
});

test("a run that ends cancelled notifies once with its code", async () => {
  const t = await triggerServer(every(), {
    handlers: { claim: sequence({ items: [1] }), flow: fail(codes.cancelled) },
  });
  await t.until(() => t.count("notification sent") === 1);
  const runId = String(t.entries[0]?.runId);
  expect((await t.server.engine.runs.read(runId))?.status).toBe("cancelled");
  await t.server.close({ graceMs: minute });
  expect(await notices(t.server)).toStrictEqual([
    { event: "run failed", task: "flow", runId, code: codes.cancelled, ...named("flow#claim") },
  ]);
});

test("a source that fails five polls in a row notifies once, and again after a success", async () => {
  fakeTimers();
  const down = fail(codes.unavailable);
  const claim = sequence(down, down, down, down, down, { items: [] }, down);
  const t = await triggerServer(every(), { handlers: { claim } });
  for (let tick = 1; tick <= 7; tick++) {
    if (tick > 1) {
      await vi.advanceTimersByTimeAsync(minute);
    }
    await t.until(() => t.sets.length === tick);
  }
  await t.until(() => t.count("notification sent") === 2);
  await t.server.close({ graceMs: minute });
  expect(t.count("poll failed")).toBe(6);
  const notice = {
    event: "source failing",
    task: "flow",
    ...named("flow#claim"),
    source: "claim",
    code: "unavailable",
  };
  expect(await notices(t.server)).toStrictEqual([notice, notice]);
  expect(t.entries.filter(entry => entry.msg === "notification sent").map(entry => entry.workflow)).toEqual([
    workflowId("flow#claim"),
    workflowId("flow#claim"),
  ]);
  // Every failed poll is still recorded in the trigger state.
  expect(await t.states.get(stateKey("flow#claim"))).toMatchObject({ error: codes.unavailable });
});

test("a cancelled poll notifies nothing and does not reset the rule", async () => {
  fakeTimers();
  const store = inMemoryTriggerStore();
  const poll = gate();
  const first = await triggerServer(every(), {
    store,
    handlers: { claim: (_, signal) => (first.calls("claim") === 1 ? fail(codes.unavailable)() : poll.hold(signal)) },
  });
  await first.until(() => first.count("notification sent") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await first.until(() => first.calls("claim") === 2);
  const closing = first.server.close({ graceMs: minute });
  await first.until(() => first.count("poll cancelled") === 1);
  poll.release({ items: [] });
  await closing;
  expect(first.entries.map(entry => entry.msg)).toEqual(["poll failed", "notification sent", "poll cancelled"]);
  expect(await notices(first.server)).toHaveLength(1);
  expect(await store.get(stateKey("flow#claim"))).toMatchObject({ error: codes.unavailable });
  // The state still records the failure, so the next failed poll is no change and notifies nothing.
  const second = await triggerServer(every(), { store, handlers: { claim: fail(codes.unavailable) } });
  await second.until(() => second.count("poll failed") === 1);
  await second.server.close({ graceMs: minute });
  expect(second.entries.map(entry => entry.msg)).toEqual(["poll failed"]);
  expect(await notices(second.server)).toEqual([]);
});

test("a run refused on five ticks in a row notifies once, and again after an admitted run", async () => {
  fakeTimers();
  const files = every();
  const t = await triggerServer(files, { handlers: { claim: () => ({ items: [1] }) } });
  await t.until(() => t.count("run finished") === 1);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  for (const refused of [1, 2, 3, 4, 5]) {
    await vi.advanceTimersByTimeAsync(minute);
    await t.until(() => t.count("run refused") === refused);
  }
  await t.until(() => t.count("notification sent") === 1);
  await put(t.workspace, files);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 2);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("notification sent") === 2);
  await t.server.close({ graceMs: minute });
  const refusals = t.entries.filter(entry => entry.msg === "run refused").map(entry => String(entry.runId));
  expect(refusals).toHaveLength(6);
  const notice = (runId: string | undefined) => ({
    event: "run refused",
    task: "flow",
    ...named("flow#claim"),
    runId,
    code: codes.unavailable,
  });
  const sent = await notices(t.server);
  expect(sent).toHaveLength(2);
  expect(sent).toEqual(expect.arrayContaining([notice(refusals[0]), notice(refusals[5])]));
  // Each line names the workflow, the refused run and the failure task's run that history holds for that notice.
  const runs = await recorded(t.server, "ops/notify");
  const notified = (runId: string | undefined) => runs.find(run => (run.input as JsonObject).runId === runId)?.runId;
  const line = (runId: string | undefined) => ({
    level: "info",
    msg: "notification sent",
    event: "run refused",
    runId,
    ...named("flow#claim"),
    notificationRunId: notified(runId),
  });
  expect(notified(refusals[0])).toEqual(expect.any(String));
  expect(t.entries.filter(entry => entry.msg === "notification sent")).toEqual([line(refusals[0]), line(refusals[5])]);
});

test("a schedule whose run is refused at five times in a row notifies once, and again after an admitted run", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const files = notifying(scheduled('{ cron: "* * * * *" }'));
  const t = await scheduleServer(files);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  await vi.advanceTimersByTimeAsync(30000);
  for (let time = 1; time <= 5; time++) {
    if (time > 1) {
      await vi.advanceTimersByTimeAsync(minute);
    }
    await t.until(() => t.count("run refused") === time);
  }
  await t.until(() => t.count("notification sent") === 1);
  await put(t.workspace, files);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 1);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("notification sent") === 2);
  await t.server.close({ graceMs: minute });
  const sent = (await notices(t.server)) as JsonObject[];
  expect(sent.map(({ event, task, workflow, name, code }) => ({ event, task, workflow, name, code }))).toEqual([
    { event: "run refused", task: "flow", ...named("flow#schedule"), code: codes.unavailable },
    { event: "run refused", task: "flow", ...named("flow#schedule"), code: codes.unavailable },
  ]);
  expect(t.count("run refused")).toBe(6);
  const refusals = t.entries.filter(entry => entry.msg === "run refused").map(entry => entry.runId);
  expect(sent.map(notice => notice.runId).sort()).toEqual([refusals[0], refusals[5]].sort());
});

test.each([
  ["throws", "{ type: object }", codes.tool],
  ["rejects its input by schema", "{ type: object, properties: { missing: {} }, required: [missing] }", codes.invalid],
])("a failure task that %s logs notification failed, runs once and the scheduler goes on", async (_, input, code) => {
  fakeTimers();
  const files = notifying(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }), "ops/notify", input);
  const t = await triggerServer(files, {
    handlers: { claim: () => ({ items: [1] }), flow: sequence(fail(codes.tool)), notify: fail(codes.tool) },
  });
  await t.until(() => t.count("notification failed") === 1);
  const runId = String(t.entries[0]?.runId);
  const [failed] = await recorded(t.server, "ops/notify");
  expect(failed?.status).toBe("failed");
  expect(t.entries.at(-1)).toEqual({
    level: "error",
    msg: "notification failed",
    event: "run failed",
    runId,
    ...named("flow#claim"),
    notificationRunId: failed?.runId,
    error: code,
  });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 2);
  await t.server.close({ graceMs: minute });
  expect(t.entries.at(-1)).toMatchObject({ msg: "run finished", outcome: "succeeded" });
  expect(await recorded(t.server, "ops/notify")).toHaveLength(1);
  expect(t.count("notification failed")).toBe(1);
});

test("a failing run of the failure task itself, started by a workflow, notifies nothing", async () => {
  fakeTimers();
  const files = notifying(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }), "flow");
  const t = await triggerServer(files, { handlers: { claim: () => ({ items: [1] }), flow: fail(codes.tool) } });
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run finished") === 2);
  await t.server.close({ graceMs: minute });
  expect(t.entries.map(entry => entry.msg)).toEqual(["run started", "run finished", "run started", "run finished"]);
  expect(await recorded(t.server, "flow")).toHaveLength(2);
  expect(await notices(t.server)).toEqual([]);
});

test("without onFailure a failed run, a failed poll and a refused run start nothing and log as before", async () => {
  fakeTimers();
  const files = triggerFiles({ flow: "[{ source: claim, every: 60 }]" });
  files["tasks/ops/notify/task.yaml"] = fakeTask("notify");
  files["tasks/ops/notify/task.md"] = "Notify.\n";
  const claim = sequence({ items: [1] }, fail(codes.unavailable), { items: [2] });
  const t = await triggerServer(files, { handlers: { claim, flow: fail(codes.tool) } });
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("poll failed") === 1);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("run refused") === 1);
  await t.server.close({ graceMs: minute });
  const runId = String(t.entries[0]?.runId);
  expect(t.entries).toEqual([
    { level: "info", msg: "run started", ...named("flow#claim"), runId },
    { level: "error", msg: "run finished", ...named("flow#claim"), runId, outcome: codes.tool },
    { level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.unavailable },
    {
      level: "error",
      msg: "run refused",
      ...named("flow#claim"),
      runId: t.entries[3]?.runId,
      error: codes.unavailable,
    },
  ]);
  const runs: string[] = [];
  for await (const summary of t.server.engine.runs.list()) {
    runs.push(summary.task);
  }
  // The refused run is recorded as unresolved, and no run of the failure task exists.
  expect(runs.sort()).toEqual(["<unresolved>", "flow"]);
  expect(t.calls("notify")).toBe(0);
});

test("no notification log line holds a payload, a message, an item or a setting", async () => {
  fakeTimers();
  const marker = "PRIVATE_MARKER";
  const files = notifying(triggerFiles({ flow: `[{ source: claim, every: 60, with: { token: ${marker} } }]` }));
  const claim = sequence({ items: [marker], cursor: marker }, fail(codes.unavailable, marker));
  const notify = sequence(() => ({ text: marker }), fail(codes.tool, marker));
  const t = await triggerServer(files, { handlers: { claim, flow: fail(codes.tool, marker), notify } });
  await t.until(() => t.count("notification sent") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("notification failed") === 1);
  expect(t.entries.map(entry => entry.msg)).toEqual([
    "run started",
    "run finished",
    "notification sent",
    "poll failed",
    "notification failed",
  ]);
  expect(t.entries.at(-1)).toEqual({
    level: "error",
    msg: "notification failed",
    event: "source failing",
    ...named("flow#claim"),
    notificationRunId: (await recorded(t.server, "ops/notify")).find(run => run.status === "failed")?.runId,
    error: codes.tool,
  });
  expect(JSON.stringify(t.entries)).not.toContain(marker);
  expect(JSON.stringify(await notices(t.server))).not.toContain(marker);
});

test("close resolves only after a notification run in flight has finished and logged its line", async () => {
  const notification = gate();
  const t = await triggerServer(every(), {
    handlers: {
      claim: sequence({ items: [1] }),
      flow: fail(codes.tool),
      notify: (_, signal) => notification.hold(signal),
    },
  });
  await t.until(() => t.calls("notify") === 1);
  let closed = false;
  const closing = t.server.close({ graceMs: minute }).then(() => (closed = true));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(closed).toBe(false);
  notification.release();
  await closing;
  expect(t.entries.at(-1)).toMatchObject({ msg: "notification sent", event: "run failed" });
});

test("a run that fails after close was called logs notification failed and starts nothing", async () => {
  const run = Promise.withResolvers<JsonObject>();
  const t = await triggerServer(every(), { handlers: { claim: sequence({ items: [1] }), flow: () => run.promise } });
  await t.until(() => t.calls("flow") === 1);
  // The closed engine records nothing for the refused notification, so its ID is taken from the refusal itself.
  const refused: string[] = [];
  const { engine } = t.server;
  const start = engine.start.bind(engine);
  vi.spyOn(engine, "start").mockImplementation((task, input, options) => {
    const started = start(task, input, options);
    started.catch((error: unknown) => {
      if (task === "ops/notify" && error instanceof RunError) {
        refused.push(error.runId);
      }
    });
    return started;
  });
  const closing = t.server.close({ graceMs: minute });
  run.reject(new QuasitError(codes.tool, "Failed"));
  await closing;
  const runId = String(t.entries[0]?.runId);
  expect(t.entries.slice(1)).toEqual([
    { level: "error", msg: "run finished", ...named("flow#claim"), runId, outcome: codes.tool },
    {
      level: "error",
      msg: "notification failed",
      event: "run failed",
      runId,
      ...named("flow#claim"),
      notificationRunId: refused[0],
      error: codes.closed,
    },
  ]);
  expect(refused).toEqual([expect.any(String)]);
  expect(t.calls("notify")).toBe(0);
  expect(await notices(t.server)).toEqual([]);
});

test("stopping the scheduler and draining the notifier waits for a notification until its run has stopped", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const admitted = Promise.withResolvers<RunHandle>();
  const result = Promise.withResolvers<RunResult>();
  const settled = Promise.withResolvers<undefined>();
  const failed = Promise.reject(new QuasitError(codes.tool, "Failed"));
  failed.catch(() => undefined);
  const start = vi.fn((task: string) =>
    task === "flow" ? Promise.resolve({ runId: "r1", result: failed, settled: Promise.resolve() }) : admitted.promise,
  );
  const engine = { start } as unknown as Engine;
  const schedule = new Cron("* * * * *", { mode: "5-part", fixedTimeRule: "no-wildcard", timezone: "UTC" });
  const trigger = { id: "flow#schedule", name: "flow", task: "flow", input: {}, overlap: false, config: "", schedule };
  const entries: LogEntry[] = [];
  const log = (entry: LogEntry) => {
    entries.push(entry);
  };
  const notifier = serverNotifier(engine, () => "ops/notify", log);
  const scheduler = startScheduler({ engine, store: inMemoryTriggerStore(), log, notifier }, [trigger]);
  await vi.advanceTimersByTimeAsync(30000);
  expect(start.mock.calls.map(([task]) => task)).toEqual(["flow", "ops/notify"]);
  let stopped = false;
  const stopping = scheduler
    .stop()
    .then(() => notifier.drain())
    .then(() => (stopped = true));
  const turns = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await setImmediate();
    }
  };
  await turns();
  expect(stopped).toBe(false);
  admitted.resolve({ runId: "n1", result: result.promise, settled: settled.promise });
  await turns();
  expect(stopped).toBe(false);
  result.resolve({ runId: "n1", output: {} });
  await turns();
  expect(stopped).toBe(false);
  expect(entries.at(-1)).toEqual({
    level: "info",
    msg: "notification sent",
    event: "run failed",
    runId: "r1",
    workflow: "flow#schedule",
    name: "flow",
    notificationRunId: "n1",
  });
  settled.resolve(undefined);
  await expect(stopping).resolves.toBe(true);
});

test("a close while the trigger state is being read skips the poll, writes nothing and notifies nothing", async () => {
  const reading = Promise.withResolvers<undefined>();
  const read = Promise.withResolvers<undefined>();
  const states = inMemoryTriggerStore();
  const writes: string[] = [];
  const store: TriggerStore = {
    async get(id) {
      reading.resolve(undefined);
      await read.promise;
      return states.get(id);
    },
    set(id, state) {
      writes.push(id);
      return states.set(id, state);
    },
  };
  const t = await triggerServer(every(), { store, handlers: { claim: () => ({ items: [1] }) } });
  await reading.promise;
  const closing = t.server.close({ graceMs: minute });
  read.resolve(undefined);
  await closing;
  expect(t.entries).toEqual([{ level: "info", msg: "poll cancelled", ...named("flow#claim") }]);
  expect(writes).toEqual([]);
  expect(t.calls("claim")).toBe(0);
  expect(t.calls("notify")).toBe(0);
});

test("a notification the engine refuses logs the ID of the run that history holds for the refusal", async () => {
  fakeTimers();
  const poll = gate();
  const t = await triggerServer(every(), {
    handlers: { claim: (_, signal) => poll.hold(signal), flow: fail(codes.tool) },
  });
  // Removed while the poll is held, so no catalog read sees a half-removed task. An empty `ops` would be invalid.
  await t.until(() => t.calls("claim") === 1);
  await rm(join(t.workspace, "tasks/ops"), { recursive: true });
  poll.release({ items: [1] });
  await t.until(() => t.count("notification failed") === 1);
  await t.server.close({ graceMs: minute });
  const unresolved = await recorded(t.server, "<unresolved>");
  expect(unresolved).toHaveLength(1);
  expect(t.entries.at(-1)).toEqual({
    level: "error",
    msg: "notification failed",
    event: "run failed",
    runId: t.entries[0]?.runId,
    ...named("flow#claim"),
    notificationRunId: unresolved[0]?.runId,
    error: codes.unavailable,
  });
});

test.each([
  ["its source fails", () => ({ claim: fail(codes.unavailable) }), "poll failed"],
  ["its run is refused", () => ({ claim: () => ({ items: ["more than five bytes"] }) }), "run refused"],
])("a workflow that starts the failure task notifies nothing when %s", async (_, handlers, msg) => {
  const files = notifying(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }), "flow");
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { maxBytes: 5 }\n";
  const t = await triggerServer(files, { handlers: handlers() });
  await t.until(() => t.count(msg) === 1);
  await t.server.close({ graceMs: minute });
  expect(t.entries.map(entry => entry.msg)).toEqual([msg]);
  expect(t.calls("flow")).toBe(0);
});

test("two workflows on one task whose runs are refused notify once each", async () => {
  const files = notifying(
    triggerFiles({ flow: "[{ source: claim, every: 60 }, { id: again, source: claim, every: 60 }]" }),
  );
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { maxBytes: 5 }\n";
  const t = await triggerServer(files, { handlers: { claim: () => ({ items: ["more than five bytes"] }) } });
  await t.until(() => t.count("notification sent") === 2);
  await t.server.close({ graceMs: minute });
  const sent = (await notices(t.server)) as JsonObject[];
  expect(sent.map(notice => notice.name).sort()).toEqual(["flow#again", "flow#claim"]);
  expect(sent.every(notice => notice.event === "run refused" && notice.code === codes.limit)).toBe(true);
});

test("the work that watch hands to track stays pending until a failed run's notification is delivered", async () => {
  const admitted = Promise.withResolvers<RunHandle>();
  const start = vi.fn(() => admitted.promise);
  const tracked: { done: boolean }[] = [];
  const track = (work: Promise<void>) => {
    const entry = { done: false };
    tracked.push(entry);
    void work.then(() => (entry.done = true));
  };
  const entries: LogEntry[] = [];
  const notifier = failureNotifier(
    { start } as unknown as Engine,
    () => "ops/notify",
    entry => entries.push(entry),
    track,
  );
  const result = Promise.withResolvers<RunResult>();
  notifier.watch("flow", { runId: "r1", result: result.promise, settled: Promise.resolve() });
  const turns = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await setImmediate();
    }
  };
  // As the scheduler's stop sees it: nothing handed over is still pending.
  const idle = () => tracked.every(entry => entry.done);
  await turns();
  expect(idle()).toBe(false);
  result.reject(new QuasitError(codes.tool, "Failed"));
  await turns();
  expect(start).toHaveBeenCalledWith(
    "ops/notify",
    { event: "run failed", task: "flow", runId: "r1", code: "tool" },
    { origin: "failure", failedRun: "r1" },
  );
  expect(idle()).toBe(false);
  admitted.resolve({ runId: "n1", result: Promise.resolve({ runId: "n1", output: {} }), settled: Promise.resolve() });
  await turns();
  expect(idle()).toBe(true);
  expect(entries).toEqual([
    { level: "info", msg: "notification sent", event: "run failed", runId: "r1", notificationRunId: "n1" },
  ]);
});

/** The options the failure task's run is started with for each notice the notifier is handed. */
async function startOptions(send: (notifier: ReturnType<typeof failureNotifier>) => void) {
  const start = vi.fn<Engine["start"]>(() => Promise.reject(new QuasitError(codes.unavailable, "Refused")));
  const tracked: Promise<void>[] = [];
  const notifier = failureNotifier(
    { start } as unknown as Engine,
    () => "ops/notify",
    () => undefined,
    work => tracked.push(work),
  );
  send(notifier);
  await Promise.all(tracked);
  return start.mock.calls.map(call => call[2]);
}

test.each<[string, Notice, JsonObject]>([
  ["run failed", { event: "run failed", task: "flow", runId: "r1", code: "tool" }, { failedRun: "r1" }],
  [
    "run refused with the refused run",
    { event: "run refused", task: "flow", ...named("flow#claim"), runId: "r2", code: "limit" },
    { failedRun: "r2" },
  ],
  ["run refused without a run", { event: "run refused", task: "flow", ...named("flow#claim"), code: "limit" }, {}],
  [
    "source failing",
    { event: "source failing", task: "flow", ...named("flow#claim"), source: "claim", code: "tool" },
    {},
  ],
  ["workflow broken", { event: "workflow broken", ...named("flow#claim"), code: "invalid" }, {}],
  ["connection broken", { event: "connection broken", name: "tickets", code: "unavailable" }, {}],
  ["pull refused", { event: "pull refused", code: "conflict", from: "a" }, {}],
])(
  "the failure task's run for %s is started as a failure report, naming only the run the notice names",
  async (_, notice, names) => {
    const options = await startOptions(notifier => {
      notifier.send(notice);
    });
    expect(options).toStrictEqual([{ origin: "failure", ...names }]);
  },
);

test("the failure task's run for a run start-up marked interrupted names that run", async () => {
  const interrupted = { runId: "r3", task: "flow", startedAt: 1, status: "interrupted" as const };
  const options = await startOptions(notifier => {
    notifyInterrupted(notifier, [interrupted]);
  });
  expect(options).toStrictEqual([{ origin: "failure", failedRun: "r3" }]);
});
