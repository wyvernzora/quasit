import { setTimeout as sleep } from "node:timers/promises";

import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, it, onTestFinished, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { asAdmin } from "../../support/store/admin.ts";
import { asking } from "../../support/durable/asking.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { longGraceMs, promptly, shortGraceMs, unhandledRejections } from "../../support/durable/closing.ts";
import { marking, outputOf } from "../../support/durable/evaluated.ts";
import { toolOf } from "../../support/durable/graph.ts";
import {
  admitted,
  hostedDatabase,
  hostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { restart } from "../../support/durable/sourced.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { driverOf, events, type Handler } from "../../support/durable/world.ts";
import { repository } from "../../support/ref-workspace.js";

const wholeMs = 600_000;
const answer = { from: "desk/first", input: {} };
const called = ["1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];

/**
 * Keep the answer to the nth question of who owns the run until the gate opens, with that answer or for the database to
 * be asked then. Of the questions the first three come before its attempt begins.
 */
function holdOwner(id: string, nth: number) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const ask = database.getWorkflowOwner.bind(database);
  const gate = Promise.withResolvers<string | undefined>();
  const asked: string[] = [];
  const spy = vi.spyOn(database, "getWorkflowOwner").mockImplementation(async run => {
    if (run === id && asked.push(run) === nth) {
      return (await gate.promise) ?? ask(run);
    }
    return ask(run);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return { asked, ...gate };
}

/** A run whose nth question of who owns it waits for an answer. Its task catches whatever its call ends with. */
async function waiting(durable: DurableWorker, nth: number) {
  const stored = await hostedDatabase();
  const world = scripted({ desk: [toolOf("desk/first")] });
  const { connections } = world;
  const body = "try { return await tools.first({}); } catch { return {}; }";
  const files = await repository(scriptOf("jobs/root", body, { first: "desk/first" }));
  const { id, ...run } = await admitted(stored, files, { identity: connections.identity });
  const owner = holdOwner(id, nth);
  onTestFinished(runsTime.reset);
  await startHere(durable, { id, ...run }, { revisions: stored.revisions, connections });
  await expect.poll(() => owner.asked, patience).toHaveLength(nth);
  return { id, world, owner };
}

interface Ended {
  readonly id: string;
  readonly database: string;
  /** Lets the root return. */
  readonly leave: () => void;
}

/** What ends a call while the check of its owner pauses, and what becomes of the run. */
const endings: readonly { ended: string; status: string; end: (ended: Ended) => unknown }[] = [
  {
    ended: "its root returns",
    status: "SUCCESS",
    end: ({ leave }) => {
      leave();
    },
  },
  {
    ended: "the time of its run is over",
    status: "ERROR",
    end: () => {
      runsTime.skip(wholeMs);
    },
  },
  {
    ended: "its run is asked to be cancelled",
    status: "CANCELLED",
    end: ({ id, database }) => asking(database).ask(id),
  },
];

durableTest.for(endings)(
  "a check that fails for a reason that can pass is not made again once $ended",
  async ({ status, end }, { durable }) => {
    const stored = await hostedDatabase();
    const { connections } = scripted({ desk: [toolOf("desk/first")] });
    const files = await repository(scriptOf("jobs/root", "return {};", { first: "desk/first" }));
    const run = await admitted(stored, files, { identity: connections.identity });
    const left = Promise.withResolvers<JsonObject>();
    const leave = () => {
      left.resolve({});
    };
    const root: Handler = ({ call }) => Promise.race([call("first", {}), left.promise]);
    const owner = holdOwner(run.id, 6);
    onTestFinished(runsTime.reset);
    await startHere(durable, run, {
      revisions: stored.revisions,
      connections,
      driver: driverOf({ "jobs/root": root }),
    });
    await expect.poll(() => owner.asked, patience).toHaveLength(6);
    owner.reject(Object.assign(new Error("the connection was lost"), { code: "ECONNRESET" }));
    await new Promise(setImmediate);
    await end({ id: run.id, database: durable.database, leave });
    await expect.poll(() => durable.runs().isUnderWay(run.id), patience).toBe(false);
    expect(await statusOf(durable.database, run.id)).toBe(status);
    const reads = vi.spyOn(marking, "read");
    // Longer than the first pause.
    await sleep(1_500);
    expect(reads).not.toHaveBeenCalled();
    reads.mockRestore();
    expect(owner.asked).toHaveLength(6);
  },
);

/** What the evaluation then records of the call and of the root. */
const timedOut = ["4 4:4:0/0:result", "5 4:4:0:close"];

const spots = [
  { when: "before the sources are asked", nth: 4, lists: 0, steps: [] },
  { when: "once the sources have answered", nth: 5, lists: 1, steps: [] },
  { when: "before a call", nth: 6, lists: 1, steps: [...called, ...timedOut] },
  { when: "once the source of a call has listed", nth: 7, lists: 2, steps: [...called, ...timedOut] },
];
const failure = new Error("the database is broken");
const lates = ["an answer", "a failure"] as const;

durableTest.for(
  spots.flatMap(spot => lates.flatMap(late => [true, false].map(isTimely => ({ ...spot, late, isTimely })))),
)(
  "a run whose time ends as it waits for its owner $when ends as that, with $late after it, by a timer: $isTimely",
  async ({ nth, lists, steps, late, isTimely }, { durable }) => {
    const log = await logged(async () => {
      const { id, world, owner } = await waiting(durable, nth);
      const say = () => {
        if (late === "an answer") {
          owner.resolve(undefined);
        } else {
          owner.reject(failure);
        }
      };
      if (isTimely) {
        runsTime.skip(wholeMs);
        await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
        say();
      } else {
        runsTime.block(wholeMs);
        say();
      }
      await expect(durable.runs().result(id)).rejects.toThrow("timeout");
      await new Promise(setImmediate);
      expect(owner.asked).toHaveLength(nth);
      expect(world.requests).toEqual(Array.from({ length: lists }, () => "list desk.sentinel sentinel-1"));
      expect(world.leases).toEqual({ acquired: lists, released: lists });
      expect(await outline(durable.database, id)).toEqual(["0 4", ...steps]);
    });
    expect(log).not.toContain('"level":"error"');
  },
);

const lost = "is no longer owned by this execution";

// The library refuses the end of a step too, by its own look at the owner.
durableTest.for([
  { when: "before the sources are asked", nth: 4, isTold: false, steps: [] },
  { when: "before a call", nth: 6, isTold: false, steps: ["0 4", ...called] },
  { when: "before the sources are asked", nth: 4, isTold: true, steps: [] },
  { when: "before a call", nth: 6, isTold: true, steps: ["0 4", ...called] },
])(
  "a run taken over as it waits for its owner $when gets no outcome of the attempt that lost it, told: $isTold",
  async ({ nth, isTold, steps }, { durable }) => {
    const { id, world, owner } = await waiting(durable, nth);
    const { requests } = world;
    const before = [...requests];
    const thrown = events.length;
    const other = "UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1";
    await asAdmin(other, durable.database, [id]);
    if (isTold) {
      runsTime.block(wholeMs);
      owner.resolve(undefined);
    } else {
      runsTime.skip(wholeMs);
    }
    await expect.poll(() => events.slice(thrown).join(), patience).toContain(lost);
    owner.resolve(undefined);
    await new Promise(setImmediate);
    expect(requests).toEqual(before);
    expect(await outline(durable.database, id)).toEqual(steps);
    expect(await storedRun(durable.database, id)).toMatchObject({ status: "PENDING", owner_xid: "another" });
    await durable.runs().cancel(id);
    await restart(durable);
  },
);

durableTest.for([
  { when: "once the sources have answered", nth: 5, lists: 1 },
  { when: "once the source of a call has listed", nth: 7, lists: 2 },
])("a run cancelled as it waits for its owner $when lets go of all without the answer", async (given, { durable }) => {
  const { nth, lists } = given;
  const { id, world, owner } = await waiting(durable, nth);
  const { ask, resolution } = asking(durable.database);
  await ask(id);
  expect(await resolution(id)).toBe("confirmed");
  await expect.poll(() => durable.runs().isUnderWay(id), patience).toBe(false);
  expect(world.leases).toEqual({ acquired: lists, released: lists });
  expect(world.requests).toHaveLength(lists);
  owner.resolve(undefined);
});

durableTest.for(
  [
    { when: "once the sources have answered", nth: 5, lists: 1, steps: [], graceMs: longGraceMs },
    // The run goes on until the cutoff, which this soon follows.
    {
      when: "once the source of a call has listed",
      nth: 7,
      lists: 2,
      steps: ["0 4", ...called],
      graceMs: shortGraceMs,
    },
  ].flatMap(spot => lates.map(late => ({ ...spot, late }))),
)("a close does not wait for the owner $when, and leaves the run, with $late after it", async (given, { durable }) => {
  const { nth, lists, steps, late, graceMs } = given;
  const { id, world, owner } = await waiting(durable, nth);
  const owned = await storedRun(durable.database, id);
  const unhandled = unhandledRejections();
  expect(await promptly(durable.runs().close(graceMs))).toEqual({ status: "stopped" });
  expect(world.leases).toEqual({ acquired: lists, released: lists });
  if (late === "an answer") {
    // The one the database would have given, since it cannot be asked once the runs are closed.
    owner.resolve(String(owned?.owner_xid));
  } else {
    owner.reject(failure);
  }
  await new Promise(setImmediate);
  expect(world.requests).toHaveLength(lists);
  expect(unhandled).toEqual([]);
  expect(await outline(durable.database, id)).toEqual(steps);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await durable.launch();
  if (steps.length > 0) {
    await durable.runs().cancel(id);
  }
  durable.runs().ready();
  if (steps.length === 0) {
    expect(await outputOf(id, await durable.runs().result(id))).toEqual(answer);
  }
});

it("runs that call a tool until their time is over all end as that, on a healthy database", async () => {
  const stored = await hostedDatabase();
  const body = "for (;;) { await tools.value({ key: 'one' }); }";
  const files = await repository(scriptOf("jobs/root", body, { value: ["kv/get", "with: { namespace: notes }"] }));
  const limits = { timeoutMs: 1_500, maxToolCalls: 100_000 };
  const runs = await Promise.all(Array.from({ length: 16 }, () => admitted(stored, files, { limits })));
  const server = await hostedProcess(stored.database);
  for (const run of runs) {
    await startRun(server, run);
  }
  const ends = () => Promise.all(runs.map(({ id }) => statusOf(stored.database, id)));
  await expect.poll(ends, patience).toEqual(runs.map(() => "ERROR"));
  for (const { id } of runs) {
    await expect(server.ask("result", id)).rejects.toThrow("timeout");
  }
  // On a busy host the time of a run can be over before its first call.
  const outlines = await Promise.all(runs.map(({ id }) => outline(stored.database, id)));
  expect(outlines.some(({ length }) => length > 4)).toBe(true);
  expect(server.output()).not.toContain('"level":"error"');
});
