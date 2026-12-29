import { describe, expect, it, test, vi } from "vitest";

import { codes, type JsonObject, QuasitError } from "@quasit/core";

import { withPostgres } from "../../../store-postgres/test/database.js";
import { call, settledRun } from "../support/api-workspace.js";
import { clocks } from "../support/schedule-workspace.js";
import {
  fakeTask,
  gate,
  itemsOutput,
  named,
  settingsFile,
  settingsOf,
  stateKey,
  triggerServer,
  workflow,
  workflowId,
} from "../support/trigger-workspace.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

type Options = NonNullable<Parameters<typeof triggerServer>[1]>;
type Opened = Awaited<ReturnType<typeof triggerServer>>;

const minute = 60000;
const start = "2027-01-01T00:00:30.000Z";
const input = "{ type: object, properties: { items: { type: array }, mode: { type: string } }, required: [items] }";

/** A source `claim`, a task `flow` that takes a `mode` beside its items, and the settings holding these workflows. */
const files = (...workflows: JsonObject[]) => ({
  "tasks/claim/task.yaml": fakeTask("claim", { output: itemsOutput }),
  "tasks/claim/task.md": "Claim.\n",
  "tasks/flow/task.yaml": fakeTask("flow", { input }),
  "tasks/flow/task.md": "Handle.\n",
  [settingsFile]: settingsOf(workflows),
});

/** The workflow `polled`, on `claim` every minute with the fixed input `{ mode: "quick" }`. */
const polled = (extra: JsonObject = {}, trigger: JsonObject = {}) =>
  workflow("polled", "flow", { source: "claim", every: 60, ...trigger }, { input: { mode: "quick" }, ...extra });

/** Answer each call with the next output, then with an empty poll. */
const sequence =
  (...outputs: JsonObject[]) =>
  () =>
    outputs.shift() ?? { items: [] };

/** `POST /workflows/<id>/run` for the workflow with this name, with no body. */
const runOnce = (t: Opened, name = "polled", body = "") =>
  call(t.server.apiPort ?? 0, "POST", `/workflows/${workflowId(name)}/run`, body);

const answer = async (asking: ReturnType<typeof runOnce>) => {
  const got = await asking;
  return [got.status, got.json] as const;
};

/** What `GET /workflows/state` says of the workflow with this name. */
async function stateOf(t: Opened, name = "polled") {
  const { workflows } = (await call(t.server.apiPort ?? 0, "GET", "/workflows/state")).json as {
    workflows: JsonObject[];
  };
  return workflows.find(({ id }) => id === workflowId(name));
}

function recordedCases(open: (options: Options) => Promise<Opened>) {
  it("a poll with items starts one run with the fixed input and the items, recorded as the workflow's request", async () => {
    const t = await open({ api: true, handlers: { claim: sequence({ items: [1, 2], cursor: "c1" }) } });
    const [status, json] = await answer(runOnce(t));
    expect(status).toBe(202);
    const { runId } = json as { runId: string };
    const port = t.server.apiPort ?? 0;
    const { json: read } = await settledRun(port, runId);
    expect((read as { run: JsonObject }).run).toMatchObject({
      task: "flow",
      status: "succeeded",
      workflow: { id: workflowId("polled"), name: "polled" },
      origin: "request",
    });
    expect((read as { run: JsonObject }).run).not.toHaveProperty("test");
    expect(t.inputs.claim).toEqual([{ settings: {} }]);
    expect(t.inputs.flow).toEqual([{ mode: "quick", items: [1, 2] }]);
    const listed = await call(port, "GET", `/runs?workflow=${workflowId("polled")}&origin=request`);
    expect((listed.json as { runs: { runId: string }[] }).runs.map(run => run.runId)).toEqual([runId]);
    await t.until(() => t.count("run finished") === 1);
    expect(t.entries).toEqual([
      { level: "info", msg: "run started", ...named("polled"), runId },
      { level: "info", msg: "run finished", ...named("polled"), runId, outcome: "succeeded" },
    ]);
  });
}

describe("a requested tick in memory", () => {
  recordedCases(options => triggerServer(files(polled({ enabled: false })), options));
});

withPostgres("a requested tick in Postgres", url => {
  recordedCases(options => triggerServer(files(polled({ enabled: false })), { ...options, url: url() }));
});

test("a poll with no items answers 200 {}, starts nothing and stores the cursor and the time", async () => {
  clocks(start);
  const t = await triggerServer(files(polled()), {
    api: true,
    handlers: { claim: sequence({ items: [], cursor: 7 }) },
  });
  expect(await answer(runOnce(t))).toEqual([200, {}]);
  expect(await t.states.get(stateKey("polled", "claim"))).toEqual({ cursor: 7, polledAt: Date.parse(start) });
  expect(t.calls("flow")).toBe(0);
  expect(t.entries).toEqual([]);
});

test("the next timer tick polls with the cursor a requested tick stored, and the timer is not moved", async () => {
  clocks(start);
  const t = await triggerServer(files(polled()), {
    api: true,
    handlers: { claim: sequence({ items: [] }, { items: [], cursor: 7 }) },
  });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("claim") === 1);
  await vi.advanceTimersByTimeAsync(minute / 2);
  expect(await answer(runOnce(t))).toEqual([200, {}]);
  expect(await stateOf(t)).toEqual({
    id: workflowId("polled"),
    polledAt: Date.parse(start) + minute / 2,
    nextAt: Date.parse(start) + minute,
  });
  await vi.advanceTimersByTimeAsync(minute / 2);
  await t.until(() => t.calls("claim") === 3);
  expect(t.inputs.claim).toEqual([{ settings: {} }, { settings: {} }, { settings: {}, cursor: 7 }]);
});

test("a schedule's tick starts one run with now as its item, and its next time is unchanged", async () => {
  clocks(start);
  const timed = workflow("timed", "flow", { source: "schedule", with: { cron: "0 * * * *" } });
  const t = await triggerServer(files(timed), { api: true });
  const [status, json] = await answer(runOnce(t, "timed"));
  expect([status, Object.keys(json as object)]).toEqual([202, ["runId"]]);
  await t.until(() => t.calls("flow") === 1);
  expect(t.inputs.flow).toEqual([{ items: [{ scheduledAt: start }] }]);
  expect(await stateOf(t, "timed")).toEqual({
    id: workflowId("timed"),
    nextAt: Date.parse("2027-01-01T01:00:00.000Z"),
  });
});

test.each([
  ["refused while a run it started is active", {}, [409, { code: "running" }], 1],
  ["allowed beside an active run with overlap", { overlap: true }, [202], 2],
])("a requested tick is %s", async (_, trigger, expected, polls) => {
  clocks(start);
  const run = gate();
  const t = await triggerServer(files(polled({}, trigger)), {
    api: true,
    handlers: { claim: () => ({ items: [1] }), flow: (_input, signal) => run.hold(signal) },
  });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("flow") === 1);
  const [status, json] = await answer(runOnce(t));
  expect([status, ...(status === 202 ? [] : [json])]).toEqual(expected);
  expect(t.calls("claim")).toBe(polls);
  expect(t.count("tick skipped")).toBe(0);
  run.release();
});

test("a requested tick is refused while the timer's poll is in flight", async () => {
  clocks(start);
  const poll = gate();
  const t = await triggerServer(files(polled()), { api: true, handlers: { claim: (_, signal) => poll.hold(signal) } });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("claim") === 1);
  const asking = answer(runOnce(t));
  // A tick beside the timer's would poll again, and wait for the held poll, before it answered.
  const second = t.until(() => t.calls("claim") === 2);
  second.catch(() => undefined);
  await Promise.race([asking, second]);
  expect(t.calls("claim")).toBe(1);
  expect(await asking).toEqual([409, { code: "running" }]);
  poll.release({ items: [] });
});

test("the timer's tick is skipped while a requested tick is in flight, and the run it starts holds later ticks", async () => {
  clocks(start);
  const poll = gate();
  const run = gate();
  const t = await triggerServer(files(polled()), {
    api: true,
    handlers: { claim: (_, signal) => poll.hold(signal), flow: (_input, signal) => run.hold(signal) },
  });
  const asking = runOnce(t);
  await t.until(() => t.calls("claim") === 1);
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.count("tick skipped") === 1);
  poll.release({ items: [1] });
  expect((await asking).status).toBe(202);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("tick skipped") === 2);
  expect(t.entries.filter(entry => entry.msg === "tick skipped")).toEqual([
    { level: "info", msg: "tick skipped", ...named("polled"), reason: "polling" },
    { level: "info", msg: "tick skipped", ...named("polled"), reason: "running" },
  ]);
  expect(t.calls("claim")).toBe(1);
  run.release();
});

test("a schedule that replaces a source under the same ID ticks only once the source's execution has stopped", async () => {
  clocks(start);
  const poll = gate();
  const t = await triggerServer(files(polled()), {
    api: true,
    // The source ignores its cancellation, so its execution outlasts the poll's result.
    handlers: { claim: () => poll.hold(new AbortController().signal) },
  });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("claim") === 1);
  const timed = workflow("polled", "flow", { source: "schedule", with: { cron: "0 * * * *" } }, { input: {} });
  expect((await t.put([timed])).status).toBe(200);
  await t.until(() => t.count("poll cancelled") === 1);
  expect(await answer(runOnce(t))).toEqual([409, { code: "running" }]);
  await vi.advanceTimersByTimeAsync(60 * minute);
  await t.until(() => t.count("tick skipped") === 1);
  expect(t.entries.find(({ msg }) => msg === "tick skipped")).toEqual({
    level: "info",
    msg: "tick skipped",
    ...named("polled"),
    reason: "polling",
  });
  expect(t.calls("flow")).toBe(0);
  poll.release({ items: [] });
  expect((await answer(runOnce(t)))[0]).toBe(202);
  await t.until(() => t.calls("flow") === 1);
});

test("a switched-off workflow runs once and still gets no timer", async () => {
  clocks(start);
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    handlers: { claim: sequence({ items: ["a"] }) },
  });
  expect((await answer(runOnce(t)))[0]).toBe(202);
  await t.until(() => t.count("run finished") === 1);
  expect(await stateOf(t)).toEqual({ id: workflowId("polled"), polledAt: Date.parse(start) });
  await vi.advanceTimersByTimeAsync(2 * minute);
  expect(t.calls("claim")).toBe(1);
});

test.each([
  ["a broken workflow", polled({}, { source: "gone" }), "Unknown source task at /settings/workflows/0/trigger/source"],
  [
    "a switched-off one that would be broken",
    polled({ enabled: false, task: "missing" }),
    "Unknown task at /settings/workflows/0/task",
  ],
])("%s is refused 409 invalid with the rule", async (_, broken, message) => {
  const t = await triggerServer(files(broken), { api: true });
  expect(await answer(runOnce(t))).toEqual([409, { code: codes.invalid, message }]);
  expect(t.calls("claim") + t.calls("flow")).toBe(0);
});

test("an unknown workflow is 404, a body other than none or {} is 400, and another method is 405", async () => {
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    handlers: { claim: () => ({ items: [] }) },
  });
  expect(await answer(runOnce(t, "unknown"))).toEqual([404, { code: "not_found" }]);
  expect(await answer(runOnce(t, "polled", '{"input":{}}'))).toEqual([400, { code: codes.invalid }]);
  expect(await answer(runOnce(t, "polled", "{}"))).toEqual([200, {}]);
  const got = await call(t.server.apiPort ?? 0, "GET", `/workflows/${workflowId("polled")}/run`);
  expect([got.status, got.headers.allow, got.json]).toEqual([405, "POST", { code: "method_not_allowed" }]);
});

test("a body over 1,024 bytes is 413 limit whatever it holds, and one of that size is read", async () => {
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    handlers: { claim: () => ({ items: [] }) },
  });
  const body = "{" + " ".repeat(1022) + "}";
  expect(await answer(runOnce(t, "polled", body + " "))).toEqual([413, { code: codes.limit }]);
  expect(await answer(runOnce(t, "polled", "x".repeat(1025)))).toEqual([413, { code: codes.limit }]);
  expect(t.calls("claim")).toBe(0);
  expect(await answer(runOnce(t, "polled", body))).toEqual([200, {}]);
});

test("a run the engine refuses is answered with the engine's code and the run's ID", async () => {
  const small = files(polled({ enabled: false }));
  small["tasks/flow/task.yaml"] += "limits: { maxBytes: 5 }\n";
  const t = await triggerServer(small, { api: true, handlers: { claim: () => ({ items: [1] }) } });
  expect(await answer(runOnce(t))).toEqual([413, { code: codes.limit, runId: expect.any(String) as string }]);
  expect(t.calls("flow")).toBe(0);
});

/** A source that fails with this code. */
const failing = (code: QuasitError["code"]) => () => {
  throw new QuasitError(code, "Down");
};

test.each<[string, () => JsonObject, string]>([
  ...[codes.tool, codes.provider, codes.structured, codes.timeout, codes.unavailable].map(
    (code): [string, () => JsonObject, string] => [code, failing(code), code],
  ),
  ["an output without items", () => ({}), codes.invalid],
])("a poll that fails with %s answers 502 poll_failed and stores the error", async (_, claim, error) => {
  clocks(start);
  const t = await triggerServer(files(polled({ enabled: false })), { api: true, handlers: { claim } });
  expect(await answer(runOnce(t))).toEqual([502, { code: "poll_failed", error }]);
  expect(await stateOf(t)).toEqual({ id: workflowId("polled"), polledAt: Date.parse(start), error });
  expect(t.entries).toEqual([{ level: "error", msg: "poll failed", ...named("polled"), error }]);
});

test("a trigger store that fails answers 503 unavailable, and the server stays up with no tick left in flight", async () => {
  const down = () => Promise.reject(new Error("Down"));
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    store: { get: down, set: down },
    handlers: { claim: () => ({ items: [1] }) },
  });
  expect(await answer(runOnce(t))).toEqual([503, { code: codes.unavailable }]);
  // A tick still in flight would refuse this one as running.
  expect(await answer(runOnce(t))).toEqual([503, { code: codes.unavailable }]);
  expect((await call(t.server.apiPort ?? 0, "GET", "/settings")).status).toBe(200);
  expect(t.calls("claim") + t.calls("flow")).toBe(0);
  expect(t.entries).toEqual([
    { level: "error", msg: "poll failed", ...named("polled"), error: codes.internal },
    { level: "error", msg: "poll failed", ...named("polled"), error: codes.internal },
  ]);
});

test.each([
  ["a switched-off workflow is changed", false, [polled({ enabled: false, input: { mode: "full" } })]],
  ["an enabled workflow is removed", true, []],
])(
  "a requested tick in flight when %s is cancelled, answers conflict and puts the cursor back",
  async (_, enabled, next) => {
    clocks(start);
    const poll = gate();
    const t = await triggerServer(files(polled({ enabled })), {
      api: true,
      handlers: { claim: () => poll.hold(new AbortController().signal) },
    });
    await t.states.set(stateKey("polled", "claim"), { cursor: "before", polledAt: 1 });
    const asking = runOnce(t);
    await t.until(() => t.calls("claim") === 1);
    expect((await t.put(next)).status).toBe(200);
    poll.release({ items: [1], cursor: "after" });
    expect(await answer(asking)).toEqual([409, { code: "conflict" }]);
    expect(await t.states.get(stateKey("polled", "claim"))).toEqual({ cursor: "before", polledAt: 1 });
    expect(t.calls("flow")).toBe(0);
    expect(t.entries.filter(({ msg }) => msg !== "settings stored")).toEqual([
      { level: "info", msg: "poll cancelled", ...named("polled") },
    ]);
  },
);

test("a workflow switched off while its requested poll is in flight still starts its one run", async () => {
  clocks(start);
  const poll = gate();
  const t = await triggerServer(files(polled()), {
    api: true,
    handlers: { claim: () => poll.hold(new AbortController().signal) },
  });
  const asking = runOnce(t);
  await t.until(() => t.calls("claim") === 1);
  expect((await t.put([polled({ enabled: false })])).status).toBe(200);
  poll.release({ items: [1] });
  expect((await answer(asking))[0]).toBe(202);
  await t.until(() => t.calls("flow") === 1);
  expect(t.inputs.flow).toEqual([{ mode: "quick", items: [1] }]);
  expect(t.calls("claim")).toBe(1);
});

test("a rename while a requested tick is in flight keeps the tick, under the new name", async () => {
  const poll = gate();
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    handlers: { claim: () => poll.hold(new AbortController().signal) },
  });
  const asking = runOnce(t);
  await t.until(() => t.calls("claim") === 1);
  expect((await t.put([polled({ enabled: false, name: "renamed" })])).status).toBe(200);
  poll.release({ items: [1] });
  const [status, json] = await answer(asking);
  expect(status).toBe(202);
  await t.until(() => t.count("run started") === 1);
  expect(t.entries.find(({ msg }) => msg === "run started")).toEqual({
    level: "info",
    msg: "run started",
    workflow: workflowId("polled"),
    name: "renamed",
    runId: (json as { runId: string }).runId,
  });
});

test("shutdown refuses a request's connection, and cancels a tick in flight, which starts no run", async () => {
  const t = await triggerServer(files(polled({ enabled: false })), {
    api: true,
    handlers: { claim: (_, signal) => gate().hold(signal) },
  });
  // Shutdown drops the connection of a request in flight, so what it is answered, if anything, is not asserted.
  const inFlight = runOnce(t).catch(() => undefined);
  await t.until(() => t.calls("claim") === 1);
  const closing = t.server.close({ graceMs: 0 });
  await expect(runOnce(t)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  await closing;
  await inFlight;
  expect(t.entries).toEqual([{ level: "info", msg: "poll cancelled", ...named("polled") }]);
  expect(t.calls("flow")).toBe(0);
});
