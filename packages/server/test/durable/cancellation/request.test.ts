import { StatusString } from "@dbos-inc/dbos-sdk";
import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import { unfinishedStatuses } from "../../../dist/durable/cancellation/run-row.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { change, facts, lockWaiters, storedIntent, unhurried, unlaunched } from "../../support/durable/cancelling.ts";
import { losingCommits } from "../../support/durable/commits.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { asAdmin } from "../../support/store/database.js";

const asking = (runId: string, actor = "ada", signal = unhurried()) => ({ runId, actor, signal });

it("a request is committed for a queued and a running run, whatever the epoch, and stops neither", async () => {
  const { database, pool, enqueue, begin } = await unlaunched();
  await enqueue("queued", "an older epoch");
  await begin("running");
  for (const id of ["queued", "running"]) {
    const before = await storedRun(database, id);
    const asked = await askToCancel(pool, asking(id));
    expect(asked).toMatchObject({ kind: "recorded", intent: { runId: id, actor: "ada", resolution: null } });
    expect(await storedIntent(database, id)).toMatchObject({ actor: "ada", resolution: null });
    expect(await storedRun(database, id)).toEqual(before);
  }
});

it("only a run of this application gets a request", async () => {
  const { database, pool, enqueue } = await unlaunched();
  const strangers = {
    foreign: "application_name = 'other'",
    unclaimed: "application_name = NULL",
    other: "name = 'x'",
  };
  for (const [id, columns] of Object.entries(strangers)) {
    await enqueue(id);
    await change(database, id, columns);
  }
  for (const id of [...Object.keys(strangers), "missing"]) {
    expect(await askToCancel(pool, asking(id))).toEqual({ kind: "unknown" });
    expect(await storedIntent(database, id)).toBeUndefined();
  }
});

it("each status of the library is one of a run that has ended or one of a run that has not", async () => {
  const { database, pool, enqueue } = await unlaunched();
  const ended = ["SUCCESS", "ERROR", "CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"];
  // A status that is new to the library would otherwise be taken for an end.
  expect([...unfinishedStatuses, ...ended].sort()).toEqual(Object.values(StatusString).sort());
  for (const status of Object.values(StatusString)) {
    await enqueue(status);
    await change(database, status, `status = '${status}'`);
    const { kind } = await askToCancel(pool, asking(status));
    expect({ status, kind }).toEqual({ status, kind: ended.includes(status) ? "ended" : "recorded" });
  }
});

it("the first of two actors keeps the request, with its time, however often either asks", async () => {
  const { database, pool, enqueue } = await unlaunched();
  await enqueue("one");
  const unlock = await holdLock(database, "BEGIN; SELECT FROM dbos.workflow_status FOR UPDATE");
  const first = askToCancel(pool, asking("one", "ada"));
  await lockWaiters(database, 1);
  const second = askToCancel(pool, asking("one", "bob"));
  await lockWaiters(database, 2);
  await unlock();
  const kept = await first;
  expect(kept).toMatchObject({ kind: "recorded", intent: { actor: "ada" } });
  expect(await second).toEqual(kept);
  await change(database, "one", "status = 'SUCCESS'");
  expect(await askToCancel(pool, asking("one", "bob"))).toEqual(kept);
  expect(await askToCancel(pool, asking("one", "ada"))).toEqual(kept);
});

it("a request waits for the end of the run that is being written, and then finds it", async () => {
  const { database, pool, begin } = await unlaunched();
  await begin("one");
  const ending = await pool.connect();
  await ending.query("BEGIN");
  await ending.query("UPDATE dbos.workflow_status SET status = 'SUCCESS', owner_xid = NULL");
  const asked = askToCancel(pool, asking("one"));
  await lockWaiters(database, 1);
  await ending.query("COMMIT");
  ending.release();
  expect(await asked).toEqual({ kind: "ended" });
});

it("a request whose commit is not answered is looked up, and made again only if it was lost", async () => {
  const { database, pool, enqueue } = await unlaunched();
  for (const fate of ["unanswered", "unsent"] as const) {
    await enqueue(fate);
    const asked = await askToCancel(losingCommits(pool, [fate]), asking(fate));
    const stored = await storedIntent(database, fate);
    expect(asked).toMatchObject({ kind: "recorded", intent: { actor: "ada", requestedAt: stored?.requested_at } });
  }
});

it("a request that cannot be looked up either fails as unknown, and the next one tells", async () => {
  const { database, pool, enqueue } = await unlaunched();
  await enqueue("one");
  const asked = askToCancel(losingCommits(pool, ["unsent", "unsent"]), asking("one"));
  await expect(asked).rejects.toThrow(UnknownCommitError);
  expect(await storedIntent(database, "one")).toBeUndefined();
  await expect(askToCancel(losingCommits(pool, ["unanswered", "unanswered"]), asking("one"))).rejects.toThrow(
    UnknownCommitError,
  );
  expect(await askToCancel(pool, asking("one", "bob"))).toMatchObject({ intent: { actor: "ada" } });
});

it("a request that fails or is given up before its commit leaves nothing", async () => {
  const { database, pool, enqueue } = await unlaunched();
  await enqueue("one");
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE quasit_run_cancellation");
  const givenUp = new AbortController();
  const asked = askToCancel(pool, asking("one", "ada", givenUp.signal));
  await lockWaiters(database, 1);
  givenUp.abort(new Error("given up"));
  await expect(asked).rejects.toThrow("given up");
  await unlock();
  await asAdmin("ALTER TABLE quasit_run_cancellation ADD CONSTRAINT none CHECK (actor <> 'ada')", database);
  await expect(askToCancel(pool, asking("one"))).rejects.toMatchObject({
    code: codes.unavailable,
    message: "Database request failed",
  });
  expect(await facts(database, "one")).toMatchObject({ status: "ENQUEUED", resolution: undefined });
  await expect(askToCancel(pool, asking("\ud800"))).rejects.toMatchObject({ code: codes.invalid });
});
