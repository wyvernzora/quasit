import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import type { Pool, PoolClient } from "pg";
import { expect, vi } from "vitest";

import { CancellationRequestedError } from "../../../dist/durable/cancellation/requested.js";
import { endWait, readWaitsOfRun, writeWait } from "../../../dist/store/waits/store.js";
import { asking, holdingDecisions } from "../../support/durable/asking.ts";
import { change, lockWaiters } from "../../support/durable/cancelling.ts";
import { longGraceMs, promptly } from "../../support/durable/closing.ts";
import { losingCommits, refusingSession } from "../../support/durable/commits.ts";
import { launchedLibrary } from "../../support/durable/library.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { storedRun, storedSteps } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";

import { left, newWait, openWait, startLeaving, waitingPlace } from "./leaving.ts";

const conflict = expect.any(LibraryError.DBOSWorkflowConflictError) as unknown;
const cancelled = expect.any(LibraryError.DBOSWorkflowCancelledError) as unknown;
const executing = { status: "PENDING", queue: "runs", claim: expect.any(String) as unknown };

durableTest("a run that left lies where it waits, and nothing of its step is stored", async ({ durable }) => {
  const { database } = durable;
  let deadline: unknown;
  const first = async (id: string) => {
    deadline = (await storedRun(database, id))?.workflow_deadline_epoch_ms;
  };
  const run = await startLeaving(durable, { first });
  expect(await run.outcome).toEqual(left);
  expect(await run.after).toEqual(conflict);
  // The attempt has ended, and all that it did is stored.
  await expect.poll(() => durable.runs().isUnderWay(run.id)).toBe(false);
  expect(await run.place()).toEqual(waitingPlace);
  expect(deadline).not.toBeNull();
  expect(await storedRun(database, run.id)).toMatchObject({ workflow_deadline_epoch_ms: null });
  expect(await run.row()).toEqual({ ...run.wait, ...openWait });
  expect((await storedSteps(database, run.id)).map(([, name]) => name)).toEqual(["first"]);
});

durableTest("a run that left holds no place, and no launch takes it up", async ({ durable }) => {
  const other = async (id: string) => {
    await durable.runs().start({ id, input: id, timeoutMs: 600_000, attributes: {} });
    return durable.runs().result(id);
  };
  const relaunch = async (concurrency?: number) => {
    await durable.runs().close(longGraceMs);
    await durable.launch(concurrency === undefined ? {} : { concurrency });
    durable.runs().ready();
  };
  await relaunch(1);
  const run = await startLeaving(durable);
  expect(await run.outcome).toEqual(left);
  const atRest = await storedRun(durable.database, run.id);
  expect(await other(`beside ${run.id}`)).toContain("1 2");
  await relaunch();
  expect(await other(`after ${run.id}`)).toContain("1 2");
  expect(await storedRun(durable.database, run.id)).toEqual(atRest);
});

durableTest("a run whose database is away leaves once it is back", async ({ durable }) => {
  const run = await startLeaving(durable, { host: pool => ({ sessions: refusingSession(pool, 1) }) });
  expect(await run.outcome).toEqual(left);
  expect(await run.place()).toEqual(waitingPlace);
});

durableTest("a run whose leaving was stored without an answer has left, once", async ({ durable }) => {
  const resume = vi.fn(launchedLibrary().resumeWorkflows.bind(launchedLibrary()));
  const host = (pool: Pool) => ({
    sessions: refusingSession(losingCommits(pool, ["unanswered"]), 2),
    library: { resumeWorkflows: resume },
  });
  const run = await startLeaving(durable, { host });
  expect(await run.outcome).toEqual(left);
  expect(resume).toHaveBeenCalledOnce();
  expect(await run.place()).toEqual(waitingPlace);
  expect(await readWaitsOfRun(run.pool, run.id)).toEqual([{ ...run.wait, ...openWait }]);
});

durableTest("a run whose wait was written but which the library did not move has no wait", async ({ durable }) => {
  let written: unknown;
  const resumeWorkflows = async (...given: unknown[]) => {
    written = (await readWaitsOfRun(given[4] as PoolClient, String(given[0]))).length;
    throw new Error("The database refused it");
  };
  const run = await startLeaving(durable, { host: () => ({ library: { resumeWorkflows } }) });
  const failure = await run.outcome;
  expect(written).toBe(1);
  expect(String(failure)).toBe("Error: The run could not leave for its wait");
  expect(await run.row()).toBeUndefined();
  expect(await storedRun(durable.database, run.id)).toMatchObject({ queue_name: "runs" });
});

durableTest("a run leaves for the open wait that is there, which keeps its times", async ({ durable }) => {
  const before = (id: string) => ({ ...newWait(id), beganAt: 5, dueAt: 6 });
  const run = await startLeaving(durable, { first: (id, pool) => writeWait(pool, before(id)) });
  expect(await run.outcome).toEqual(left);
  expect(await run.place()).toEqual(waitingPlace);
  expect(await run.row()).toEqual({ ...before(run.id), ...openWait });
});

durableTest("a run leaves for a new question at the place of an earlier one, whose row stays", async ({ durable }) => {
  const earlier = (id: string) => ({ ...newWait(id), id: `earlier wait of ${id}`, position: 3 });
  const run = await startLeaving(durable, { first: (id, pool) => writeWait(pool, earlier(id)) });
  expect(await run.outcome).toEqual(left);
  expect(await run.place()).toEqual(waitingPlace);
  expect(await readWaitsOfRun(run.pool, run.id)).toEqual([
    { ...run.wait, ...openWait },
    { ...earlier(run.id), ...openWait },
  ]);
});

durableTest("a run does not leave for a wait that has ended, and is told of it", async ({ durable }) => {
  const first = async (id: string, pool: Pool) => {
    await writeWait(pool, newWait(id));
    await endWait(pool, newWait(id).id, { outcome: "reached", endedAt: 7 });
  };
  const run = await startLeaving(durable, { first });
  const row = { ...run.wait, ...openWait, outcome: "reached", endedAt: 7 };
  expect(await run.outcome).toEqual({ state: "ended", wait: row });
  expect(await durable.runs().result(run.id)).toBe("went on");
  expect(await run.row()).toEqual(row);
});

durableTest("a run does not leave for the wait of another call", async ({ durable }) => {
  const first = (id: string, pool: Pool) => writeWait(pool, { ...newWait(id), position: 2 });
  const run = await startLeaving(durable, { first });
  expect(await run.outcome).toEqual(new Error("The wait is of another call"));
  expect(await storedRun(durable.database, run.id)).toMatchObject({ queue_name: "runs" });
});

durableTest.for([
  { what: "taken over", columns: "owner_xid = 'another'", ended: conflict, place: { ...executing, claim: "another" } },
  {
    what: "cancelled",
    columns: "owner_xid = NULL, status = 'CANCELLED'",
    ended: cancelled,
    place: { ...executing, claim: null, status: "CANCELLED" },
  },
])("an execution whose run was $what moves nothing", async ({ columns, ended, place }, { durable }) => {
  const run = await startLeaving(durable, { first: id => change(durable.database, id, columns) });
  expect(await run.outcome).toEqual(ended);
  expect(await run.place()).toEqual(place);
  expect(await run.row()).toBeUndefined();
});

durableTest("a run that is asked to be cancelled does not leave", async ({ durable }) => {
  const { ask } = asking(durable.database);
  const decisions = holdingDecisions();
  const seen: unknown[] = [];
  const run = await startLeaving(durable, { first: ask });
  seen.push(await run.outcome, await run.row());
  expect(seen).toEqual([expect.any(CancellationRequestedError), undefined]);
  expect(await storedRun(durable.database, run.id)).toMatchObject({ queue_name: "runs" });
  decisions.open();
});

durableTest("a try to leave ends with the signal, and nothing of it is stored later", async ({ durable }) => {
  const { database } = durable;
  const closing = new AbortController();
  let unlock: (() => Promise<void>) | undefined;
  const first = async (id: string) => {
    unlock = await holdLock(
      database,
      `BEGIN; SELECT FROM dbos.workflow_status WHERE workflow_uuid = '${id}' FOR UPDATE`,
    );
  };
  const run = await startLeaving(durable, { first, closing: closing.signal });
  await lockWaiters(database, 1);
  closing.abort(new Error("given up"));
  const outcome = await promptly(run.outcome).finally(unlock);
  expect(outcome).toEqual(new Error("given up"));
  expect(await run.row()).toBeUndefined();
  expect(await storedRun(database, run.id)).toMatchObject({ queue_name: "runs" });
});
