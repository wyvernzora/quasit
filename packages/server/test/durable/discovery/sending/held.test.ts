import { expect, it } from "vitest";

import type { ChangeOwner } from "../../../../dist/durable/changes/owner.js";
import { sendOnce } from "../../../../dist/durable/discovery/sending/once.js";
import { patience } from "../../../support/durable/hosted.ts";
import { gate } from "../../../support/durable/library.ts";
import { ownedRun } from "../../../support/durable/local-changes.ts";
import { reserve, revoke } from "../../../support/durable/local-writes.ts";
import {
  cancel,
  checkingOf,
  decisionOf,
  deskWorld,
  driverOf,
  expire,
  takeOver,
} from "../../../support/durable/sending.ts";

it.each([
  { what: "another execution takes its run", change: takeOver, error: { name: "OwnerLostError" } },
  { what: "its run is cancelled", change: cancel, error: { name: "OwnerLostError" } },
  {
    what: "its binding is revoked",
    change: (database: string) => revoke(database, "send"),
    error: { name: "ToolError" },
  },
  {
    what: "a lease that it does not use ends",
    change: (database: string) => expire(database, "unrelated"),
    error: { code: "lease_lost" },
  },
])("a request that was begun is the only one once $what, wherever the other calls wait", async ({ change, error }) => {
  const run = await ownedRun();
  const { checking, changes } = checkingOf(run);
  await changes.claim({ entries: [{ key: "unrelated" }] });
  const world = await deskWorld(checking);
  await sendOnce(world.sending, driverOf().carryOut).result;
  expect(world.sent()).toEqual(["sentinel-1"]);

  const points = { list: gate(), slot: gate() };
  const calls = [driverOf({ list: points.list }), driverOf({ slot: points.slot })];
  const results = calls.map(({ carryOut }) => sendOnce(world.sending, carryOut).result);
  await expect.poll(() => [points.list.come(), points.slot.come()], patience).toEqual([1, 1]);
  const closing = world.close();
  // This one waits for its connection.
  results.push(sendOnce(world.sending, driverOf().carryOut).result);
  const refused = Promise.all(results.map(result => expect(result).rejects.toMatchObject(error)));
  await change(run.database, run.owner.id);
  closing.rolledBack();
  points.list.open();
  points.slot.open();
  await refused;
  expect(world.sent()).toEqual(["sentinel-1"]);
});

it("only the poll that won its decision sends, beside a run of the same ID", async () => {
  const run = await ownedRun();
  const { database, owner } = run;
  const decision = decisionOf(owner.id);
  await reserve(database, decision);
  const world = await deskWorld(checkingOf(run).checking);
  const send = (as: ChangeOwner) => sendOnce({ ...world.sending, owner: as }, driverOf().carryOut).result;
  const losing: ChangeOwner[] = [
    { kind: "poll", ...decision, generation: "8" },
    { kind: "poll", ...decision, generation: owner.claim },
    { ...owner, claim: decision.generation },
  ];
  for (const other of losing) {
    await expect(send(other), JSON.stringify(other)).rejects.toMatchObject({ name: "OwnerLostError" });
  }
  expect(world.sent()).toEqual([]);
  await send({ kind: "poll", ...decision });
  await send(owner);
  expect(world.sent()).toEqual(["sentinel-1", "sentinel-1"]);
});
