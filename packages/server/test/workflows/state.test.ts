import { expect, test, vi } from "vitest";

import { codes, inMemoryTriggerStore, QuasitError, type TriggerStore } from "@quasit/core";

import { call } from "../support/api-workspace.js";
import { clocks } from "../support/schedule-workspace.js";
import {
  settingsFile,
  settingsOf,
  triggerFiles,
  triggerServer,
  workflow,
  workflowId,
} from "../support/trigger-workspace.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const minute = 60000;
const start = Date.parse("2027-01-01T00:00:30.000Z");

/** In an order no sort would give: a schedule, a polled workflow, one switched off and one whose task is missing. */
const workflows = [
  workflow("timed", "flow", { source: "schedule", with: { cron: "*/5 * * * *" } }),
  workflow("polled", "flow", { source: "claim", every: 60 }),
  workflow("off", "flow", { source: "claim", every: 60 }, { enabled: false }),
  workflow("broken", "missing", { source: "claim", every: 60 }),
];
const files = { ...triggerFiles({ flow: "[]" }), [settingsFile]: settingsOf(workflows) };

/** What `GET /workflows/state` answers. */
async function state(port: number) {
  const got = await call(port, "GET", "/workflows/state");
  return [got.status, got.json] as const;
}

test("each workflow's state follows its polls and the scheduler, in the settings' order", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  let failing = false;
  const claim = () => {
    if (failing) {
      throw new QuasitError(codes.unavailable, "Down");
    }
    return { items: [] };
  };
  const t = await triggerServer(files, { api: true, handlers: { claim } });
  const port = t.server.apiPort ?? 0;
  const timed = { id: workflowId("timed"), nextAt: Date.parse("2027-01-01T00:05:00.000Z") };
  const off = { id: workflowId("off") };
  const broken = { id: workflowId("broken") };
  // The first poll waits for a zero-delay timer, which the fake clock has not run.
  expect(await state(port)).toEqual([
    200,
    { workflows: [timed, { id: workflowId("polled"), nextAt: start }, off, broken] },
  ]);
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.sets.length === 1);
  const polled = { id: workflowId("polled"), polledAt: start, nextAt: start + minute };
  expect(await state(port)).toEqual([200, { workflows: [timed, polled, off, broken] }]);
  failing = true;
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.count("poll failed") === 1);
  const failed = { ...polled, polledAt: start + minute, error: codes.unavailable, nextAt: start + 2 * minute };
  expect(await state(port)).toEqual([200, { workflows: [timed, failed, off, broken] }]);
  // Switched off, it keeps the state of its last poll and has no next tick.
  const switched = workflows.map(each => (each.name === "polled" ? { ...each, enabled: false } : each));
  expect((await t.put(switched)).status).toBe(200);
  const last = { id: failed.id, polledAt: failed.polledAt, error: failed.error };
  expect(await state(port)).toEqual([200, { workflows: [timed, last, off, broken] }]);
});

test("a store read held open across a tick answers the next tick after the poll it reads", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const inner = inMemoryTriggerStore();
  const hold = {
    armed: false,
    reached: Promise.withResolvers<undefined>(),
    release: Promise.withResolvers<undefined>(),
  };
  const store: TriggerStore = {
    async get(key) {
      if (hold.armed) {
        hold.armed = false;
        hold.reached.resolve(undefined);
        await hold.release.promise;
      }
      return inner.get(key);
    },
    set: (key, value) => inner.set(key, value),
  };
  const polled = workflow("polled", "flow", { source: "claim", every: 60 });
  const t = await triggerServer(
    { ...files, [settingsFile]: settingsOf([polled]) },
    {
      api: true,
      store,
      handlers: { claim: () => ({ items: [] }) },
    },
  );
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.sets.length === 1);
  hold.armed = true;
  const answer = state(t.server.apiPort ?? 0);
  await hold.reached.promise;
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.sets.length === 2);
  hold.release.resolve(undefined);
  const after = { id: workflowId("polled"), polledAt: start + minute, nextAt: start + 2 * minute };
  expect(await answer).toEqual([200, { workflows: [after] }]);
});

test("a schedule sent again with its default time zone spelled out keeps its timer", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const timed = (settings: object) =>
    workflow("timed", "flow", { source: "schedule", with: { cron: "*/5 * * * *", ...settings } });
  const t = await triggerServer({ ...files, [settingsFile]: settingsOf([timed({})]) }, { api: true });
  const port = t.server.apiPort ?? 0;
  await vi.advanceTimersByTimeAsync(4.5 * minute);
  await t.until(() => t.count("run finished") === 1);
  const kept = { id: workflowId("timed"), nextAt: Date.parse("2027-01-01T00:10:00.000Z") };
  // A step of the wall clock back moves no time a running schedule holds, while a restarted one counts from the step.
  vi.setSystemTime(new Date("2027-01-01T00:01:00.000Z"));
  expect((await t.put([timed({ timezone: "UTC" })])).status).toBe(200);
  expect(await state(port)).toEqual([200, { workflows: [kept] }]);
});

test("a trigger store that cannot be read is answered unavailable, and the server stays up", async () => {
  const states = inMemoryTriggerStore();
  let down = true;
  const store: TriggerStore = {
    get: id => (down ? Promise.reject(new Error("connection terminated")) : states.get(id)),
    set: (id, value) => states.set(id, value),
  };
  const t = await triggerServer(files, { api: true, store });
  const port = t.server.apiPort ?? 0;
  expect(await state(port)).toEqual([503, { code: codes.unavailable }]);
  expect((await call(port, "GET", "/settings")).status).toBe(200);
  down = false;
  const [status, answer] = await state(port);
  expect(status).toBe(200);
  expect((answer as { workflows: { id: string }[] }).workflows.map(({ id }) => id)).toEqual(
    workflows.map(({ id }) => id),
  );
});

test("the route follows the API's conventions for methods and hosts", async () => {
  const t = await triggerServer(files, { api: true });
  const port = t.server.apiPort ?? 0;
  const posted = await call(port, "POST", "/workflows/state", "{}");
  expect([posted.status, posted.headers.allow, posted.json]).toEqual([
    405,
    "GET, HEAD",
    { code: "method_not_allowed" },
  ]);
  const foreign = await call(port, "GET", "/workflows/state", undefined, { host: "example.com" });
  expect([foreign.status, foreign.json]).toEqual([403, { code: "forbidden" }]);
  const head = await call(port, "HEAD", "/workflows/state");
  expect([head.status, head.headers["cache-control"], head.text]).toEqual([200, "no-store", ""]);
});
