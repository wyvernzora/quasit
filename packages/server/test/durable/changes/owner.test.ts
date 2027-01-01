import { expect, it } from "vitest";

import type { ChangeOwner, Reservation } from "../../../dist/durable/changes/owner.js";
import { OwnerLostError } from "../../../dist/durable/changes/owner.js";
import { CancellationRequestedError } from "../../../dist/durable/cancellation/requested.js";
import { asAdmin } from "../../support/store/admin.ts";
import { ask, storedIntent } from "../../support/durable/cancelling.ts";
import { patience } from "../../support/durable/hosted.ts";
import { changesOf, ownedRun, waitingWith } from "../../support/durable/local-changes.ts";
import { reserve, revoke, written } from "../../support/durable/local-writes.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { cancel, decisionOf, holdingCommits, pollOf } from "../../support/durable/owners.ts";

/** The decision of a poll that no timer began. */
const requested = (id: string): Reservation["decision"] => ({
  ...{ id, generation: "7", reservation: "reserved", origin: "request" },
  ...{ action: "poll", binding: "bound", cursor: "at 3" },
});

/** What the library does as it hands the run to another execution, or takes it from every one. */
const takeOver = "UPDATE dbos.workflow_status SET owner_xid = $2 WHERE workflow_uuid = $1";

it("a run and a poll of one ID each change something only as what they are, and as the present one", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const decision = decisionOf(owner.id);
  const poll = pollOf(decision);
  const set = (as: ChangeOwner) => changesOf(world, as).set("one", 1);
  // The run is there, and no poll of its ID.
  await expect(set(poll)).rejects.toThrow(OwnerLostError);
  await reserve(database, decision);
  const others: ChangeOwner[] = [
    { ...owner, claim: poll.generation },
    { ...owner, id: "other" },
    { ...poll, generation: owner.claim },
    { ...poll, id: "other" },
  ];
  for (const other of others) {
    await expect(set(other), JSON.stringify(other)).rejects.toThrow(OwnerLostError);
  }
  expect(await written(database)).toEqual([]);
  await set(owner);
  expect(await written(database)).toEqual(["notes one 1"]);
  await set(poll);
  expect(await written(database)).toEqual(["notes one 1", "notes one 1"]);
});

it("a poll changes nothing when its reservation differs in any one thing, and something when in none", async () => {
  const world = await ownedRun();
  const { database } = world;
  const decision = decisionOf("poll");
  const differing: Record<string, Partial<Reservation>> = {
    reservation: { decision: { ...decision, reservation: "other" } },
    generation: { decision: { ...decision, generation: "8" } },
    origin: { decision: requested("poll") },
    action: { decision: { ...decision, action: "other" } },
    timer: { decision: { ...decision, timer: "daily" } },
    binding: { decision: { ...decision, binding: "other" } },
    cursor: { decision: { ...decision, cursor: null } },
    stop: { isStopped: true },
    end: { isRunning: false },
  };
  for (const [what, given] of Object.entries(differing)) {
    await asAdmin("DELETE FROM reservation", database);
    await reserve(database, decision, given);
    await expect(changesOf(world, pollOf(decision)).set("one", 1), what).rejects.toThrow(OwnerLostError);
  }
  expect(await written(database)).toEqual([]);
  for (const [nth, valid] of [decisionOf("timed"), requested("asked")].entries()) {
    await reserve(database, valid);
    await changesOf(world, pollOf(valid)).set("one", nth);
  }
  expect(await written(database)).toEqual(["notes one 0", "notes one 1"]);
});

const lockPermission = "BEGIN; SELECT FROM permission FOR UPDATE";
const lockEntry = "BEGIN; INSERT INTO quasit_kv VALUES ('notes', 'one', '0', NULL)";
const lockRun = "BEGIN; SELECT FROM dbos.workflow_status FOR UPDATE";

it.each([
  { what: "another execution takes the run", lock: lockEntry, change: takeOver, waits: "INSERT INTO quasit_kv" },
  { what: "another execution takes the run", lock: lockPermission, change: takeOver, waits: "SELECT $1 <> ALL" },
  { what: "the run is cancelled", lock: lockEntry, change: cancel, waits: "INSERT INTO quasit_kv" },
])("a change that waits as $what is not made, by the lock of $waits", async ({ lock, change, waits }) => {
  const world = await ownedRun();
  const { database, owner } = world;
  const unlock = await holdLock(database, lock);
  const refused = expect(changesOf(world, owner).set("one", 1)).rejects.toThrow(OwnerLostError);
  await expect.poll(() => waitingWith(database, waits), patience).toBe(1);
  await asAdmin(change, database, change === cancel ? [owner.id] : [owner.id, "8"]);
  await unlock();
  await refused;
  expect(await written(database)).toEqual([]);
});

it("a change that waits for the owner's row itself is not made once that has another owner", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const taking = await world.pool.connect();
  await taking.query(lockRun);
  const refused = expect(changesOf(world, owner).set("one", 1)).rejects.toThrow(OwnerLostError);
  await expect.poll(() => waitingWith(database, "SELECT FROM dbos.workflow_status"), patience).toBe(1);
  await taking.query(takeOver, [owner.id, "8"]);
  await taking.query("COMMIT");
  taking.release();
  await refused;
  expect(await written(database)).toEqual([]);
});

it.each([
  { waits: "INSERT INTO quasit_kv", lock: lockEntry },
  { waits: "SELECT $1 <> ALL", lock: lockPermission },
])("a run that is asked to be cancelled as its change waits by $waits does not make it", async ({ lock, waits }) => {
  const world = await ownedRun();
  const { database, owner } = world;
  const unlock = await holdLock(database, lock);
  const refused = expect(changesOf(world, owner).set("one", 1)).rejects.toThrow(CancellationRequestedError);
  await expect.poll(() => waitingWith(database, waits), patience).toBe(1);
  await ask(world, owner.id);
  await unlock();
  await refused;
  expect(await written(database)).toEqual([]);
});

it("a request that comes as a change is about to commit waits for it, and leaves it as it is", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const commits = holdingCommits();
  const setting = changesOf(world, owner, commits.send).set("one", 1);
  await expect.poll(commits.come, patience).toBe(1);
  const asking = ask(world, owner.id);
  await expect
    .poll(
      () => waitingWith(database, "SELECT status, application_version AS epoch FROM dbos.workflow_status"),
      patience,
    )
    .toBe(1);
  expect(await storedIntent(database, owner.id)).toBeUndefined();
  commits.open();
  await setting;
  await expect(asking).resolves.toMatchObject({ kind: "recorded" });
  await expect(changesOf(world, owner).set("one", 2)).rejects.toThrow(CancellationRequestedError);
  expect(await written(database)).toEqual(["notes one 1"]);
});

it("a request to cancel a run stops no poll of its ID, and the stop of the poll not the run", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const decision = decisionOf(owner.id);
  const winning = pollOf(decision);
  const losing = pollOf({ ...decision, generation: "6" });
  await reserve(database, decision, { isStopped: true });
  await expect(changesOf(world, winning).set("one", 1)).rejects.toThrow(OwnerLostError);
  await changesOf(world, owner).set("one", 2);
  await asAdmin("UPDATE reservation SET stopped = false", database);
  await ask(world, owner.id);
  await expect(changesOf(world, owner).set("one", 3)).rejects.toThrow(CancellationRequestedError);
  await expect(changesOf(world, losing).set("one", 4)).rejects.toThrow(OwnerLostError);
  await changesOf(world, winning).set("one", 5);
  // The run ends, and the poll that won still goes on until another decision supersedes it.
  await asAdmin(cancel, database, [owner.id]);
  await changesOf(world, winning).set("one", 6);
  await asAdmin(`UPDATE reservation SET decision = jsonb_set(decision, '{generation}', '"8"')`, database);
  await expect(changesOf(world, winning).set("one", 7)).rejects.toThrow(OwnerLostError);
  expect(await written(database)).toEqual(["notes one 2", "notes one 5", "notes one 6"]);
});

it("a takeover that comes as a change is about to commit waits for it, and leaves it as it is", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const commits = holdingCommits();
  const changes = changesOf(world, owner, commits.send);
  const claiming = changes.claim({ entries: [{ key: "one" }] });
  await expect.poll(commits.come, patience).toBe(1);
  const taking = asAdmin(takeOver, database, [owner.id, "8"]);
  await expect.poll(() => waitingWith(database, "UPDATE dbos.workflow_status"), patience).toBe(1);
  commits.open();
  await expect(claiming).resolves.toEqual({ claimed: ["one"] });
  await taking;
  expect(await written(database)).toEqual(["lease one"]);
  expect(changes.held()).toHaveLength(1);
  await expect(changes.set("one", 1)).rejects.toThrow(OwnerLostError);
  await changesOf(world, { ...owner, claim: "8" }).set("one", 2);
  expect(await written(database)).toEqual(["lease one", "notes one 2"]);
});

it("a binding that is revoked while a change waits for what grants it makes no change", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const revoking = await world.pool.connect();
  await revoking.query("BEGIN; UPDATE permission SET revoked = '{kv/set}'");
  const refused = expect(changesOf(world, owner).set("one", 1)).rejects.toThrow("not granted any more");
  await expect.poll(() => waitingWith(database, "SELECT $1 <> ALL"), patience).toBe(1);
  await revoking.query("COMMIT");
  revoking.release();
  await refused;
  await revoke(database, "lease/claim");
  await expect(changesOf(world, owner).claim({ entries: [{ key: "one" }] })).rejects.toThrow("not granted any more");
  expect(await written(database)).toEqual([]);
});

it("a change that is refused right before its commit is not made", async () => {
  const world = await ownedRun();
  const refuse = () => {
    throw new Error("refused by the test");
  };
  const changes = changesOf(world, world.owner);
  await expect(changes.claim({ entries: [{ key: "one" }] }, { refuse })).rejects.toThrow("refused by the test");
  expect(changes.held()).toEqual([]);
  expect(await written(world.database)).toEqual([]);
  await expect(changes.claim({ entries: [{ key: "one" }] })).resolves.toEqual({ claimed: ["one"] });
});
