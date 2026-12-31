import { expect, it, vi } from "vitest";

import type { CloseGate } from "../../../dist/durable/cancellation/gate.js";
import { reconcileCancellation } from "../../../dist/durable/cancellation/reconcile.js";
import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import { change, facts, type Unlaunched, unhurried, unlaunched } from "../../support/durable/cancelling.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { asAdmin } from "../../support/store/database.js";

const ask = ({ pool }: Unlaunched, runId: string) => askToCancel(pool, { runId, actor: "ada", signal: unhurried() });

/** A gate that closes at once. */
const closing = () => vi.fn<CloseGate>(() => Promise.resolve());

it("nothing is decided without a gate, whatever became of the run", async () => {
  const world = await unlaunched();
  const { database, pool, begin } = world;
  for (const id of ["running", "ended"]) {
    await begin(id);
    await ask(world, id);
  }
  await change(database, "ended", "status = 'SUCCESS', owner_xid = NULL");
  for (const id of ["running", "ended"]) {
    const before = await storedRun(database, id);
    await expect(reconcileCancellation({ sessions: pool }, id, unhurried())).rejects.toThrow("only by the host");
    expect(await facts(database, id)).toMatchObject({ resolution: null });
    expect(await storedRun(database, id)).toEqual(before);
  }
});

it("the gate of a run stays open unless a request for it is pending", async () => {
  const world = await unlaunched();
  const { database, pool, begin } = world;
  const host = { sessions: pool, closeGate: closing() };
  await begin("healthy");
  expect(await reconcileCancellation(host, "healthy", unhurried())).toBeUndefined();
  await begin("decided");
  await ask(world, "decided");
  await asAdmin("UPDATE quasit_run_cancellation SET resolution = 'lost'", database);
  expect(await reconcileCancellation(host, "decided", unhurried())).toMatchObject({ resolution: "lost" });
  expect(host.closeGate).not.toHaveBeenCalled();
  expect(await facts(database, "healthy")).toMatchObject({ status: "PENDING", resolution: undefined });
});

it("a request stays pending for a run that is no longer there or is not this application's", async () => {
  const world = await unlaunched();
  const { database, pool, begin } = world;
  for (const id of ["gone", "foreign"]) {
    await begin(id);
    await ask(world, id);
  }
  await asAdmin("DELETE FROM dbos.workflow_status WHERE workflow_uuid = 'gone'", database);
  await change(database, "foreign", "application_name = 'other'");
  for (const id of ["gone", "foreign"]) {
    const host = { sessions: pool, closeGate: closing() };
    expect(await reconcileCancellation(host, id, unhurried())).toMatchObject({ runId: id, resolution: null });
  }
  expect(await facts(database, "foreign")).toMatchObject({ status: "PENDING", resolution: null });
});

it.each(["SUCCESS", "ERROR", "CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"])(
  "a request for a run that ended as %s since is lost, and the run stays as it is",
  async status => {
    const world = await unlaunched();
    const { database, pool, begin } = world;
    await begin("one");
    await ask(world, "one");
    await change(database, "one", `status = '${status}', owner_xid = NULL, completed_at = 7, updated_at = 7`);
    const ended = await storedRun(database, "one");
    const host = { sessions: pool, closeGate: closing() };
    const decided = await reconcileCancellation(host, "one", unhurried());
    expect(decided).toMatchObject({ actor: "ada", resolution: "lost" });
    expect(host.closeGate).toHaveBeenCalledExactlyOnceWith("one");
    expect(await reconcileCancellation(host, "one", unhurried())).toEqual(decided);
    expect(await storedRun(database, "one")).toEqual(ended);
  },
);

it("nothing is decided until the gate is closed, nor if it cannot be or is waited for no longer", async () => {
  const world = await unlaunched();
  const { database, pool, begin } = world;
  await begin("one");
  await ask(world, "one");
  await change(database, "one", "status = 'SUCCESS'");
  const gate = Promise.withResolvers<undefined>();
  const asked = Promise.withResolvers<undefined>();
  const held: CloseGate = () => {
    asked.resolve(undefined);
    return gate.promise;
  };
  const deciding = reconcileCancellation({ sessions: pool, closeGate: held }, "one", unhurried());
  await asked.promise;
  // A decision that did not wait would be there long before.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await facts(database, "one")).toMatchObject({ resolution: null });
  const givenUp = new AbortController();
  const waiting = reconcileCancellation({ sessions: pool, closeGate: held }, "one", givenUp.signal);
  givenUp.abort(new Error("given up"));
  await expect(waiting).rejects.toThrow("given up");
  const stuck: CloseGate = () => Promise.reject(new Error("The gate is stuck"));
  await expect(reconcileCancellation({ sessions: pool, closeGate: stuck }, "one", unhurried())).rejects.toThrow(
    "stuck",
  );
  expect(await facts(database, "one")).toMatchObject({ resolution: null });
  gate.resolve(undefined);
  expect(await deciding).toMatchObject({ resolution: "lost" });
});
