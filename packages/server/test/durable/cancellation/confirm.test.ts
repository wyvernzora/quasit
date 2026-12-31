import { resultSuspendKey } from "@dbos-inc/dbos-sdk/internal/system_database";
import { expect, it, vi } from "vitest";

import type { CloseGate } from "../../../dist/durable/cancellation/gate.js";
import { reconcileCancellation } from "../../../dist/durable/cancellation/reconcile.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import {
  ask,
  change,
  claim,
  decidingHost,
  facts,
  lockWaiters,
  type Unlaunched,
  unhurried,
  unlaunched,
} from "../../support/durable/cancelling.ts";
import { losingCommits } from "../../support/durable/commits.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { asAdmin } from "../../support/store/database.js";

const going = { status: "PENDING", owner: claim, resolution: null, actor: "ada" };
const cancelled = { status: "CANCELLED", owner: null, resolution: "confirmed", actor: "ada" };

/** A run under way that is asked to be cancelled. */
async function asked() {
  const world = await unlaunched();
  await world.begin("one");
  await ask(world, "one");
  return world;
}

it("a run is cancelled and its request confirmed once its gate is closed, and its neighbour goes on", async () => {
  const world = await asked();
  const { database, begin, enqueue } = world;
  await begin("neighbour");
  await enqueue("queued", "an older epoch");
  await ask(world, "queued");
  const gate = Promise.withResolvers<undefined>();
  const reached = Promise.withResolvers<undefined>();
  const closeGate: CloseGate = () => {
    reached.resolve(undefined);
    return gate.promise;
  };
  const deciding = reconcileCancellation(decidingHost(world, { closeGate }), "one", unhurried());
  await reached.promise;
  // A decision that did not wait would be there long before.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await facts(database, "one")).toEqual(going);
  gate.resolve(undefined);
  expect(await deciding).toMatchObject({ runId: "one", actor: "ada", resolution: "confirmed" });
  expect(await facts(database, "one")).toEqual(cancelled);
  expect(await facts(database, "neighbour")).toMatchObject({ status: "PENDING", owner: claim, resolution: undefined });
  await reconcileCancellation(decidingHost(world), "queued", unhurried());
  expect(await facts(database, "queued")).toEqual(cancelled);
});

const rivals: Record<"success" | "error" | "cancellation", (world: Unlaunched) => Promise<unknown>> = {
  success: ({ library }) => library.recordWorkflowOutput("one", { output: '"done"' } as never, claim),
  error: ({ library }) => library.recordWorkflowError("one", { error: '"failed"' } as never, claim),
  cancellation: ({ library }) => library.cancelWorkflows(["one"]),
};

const ends = { success: "SUCCESS", error: "ERROR", cancellation: "CANCELLED" };

/** Let both go for the run's row, in this order, while it is locked. */
async function inTurn<First, Second>(database: string, first: () => Promise<First>, second: () => Promise<Second>) {
  const unlock = await holdLock(
    database,
    "BEGIN; SELECT FROM dbos.workflow_status WHERE workflow_uuid = 'one' FOR UPDATE",
  );
  const before = first();
  await lockWaiters(database, 1);
  const after = second();
  await lockWaiters(database, 2);
  await unlock();
  return [await before, await after] as const;
}

it.each(["success", "error", "cancellation"] as const)(
  "the library's own %s that comes to the run first stays, and the request is lost",
  async rival => {
    const world = await asked();
    const { database } = world;
    const decide = () => reconcileCancellation(decidingHost(world), "one", unhurried());
    const [, decided] = await inTurn(database, () => rivals[rival](world), decide);
    expect(decided).toMatchObject({ resolution: "lost" });
    expect(await facts(database, "one")).toEqual({ ...cancelled, status: ends[rival], resolution: "lost" });
    const ended = await storedRun(database, "one");
    expect(await decide()).toEqual(decided);
    expect(await storedRun(database, "one")).toEqual(ended);
  },
);

it.each(["success", "error", "cancellation"] as const)(
  "the operator who comes to the run before the library's own %s wins, and the run is not ended again",
  async rival => {
    const world = await asked();
    const { database } = world;
    const decide = () => reconcileCancellation(decidingHost(world), "one", unhurried());
    const [decided, stored] = await inTurn(database, decide, () => rivals[rival](world));
    expect(decided).toMatchObject({ resolution: "confirmed" });
    // The library says of an end whether it was stored.
    expect(stored).toBe(rival === "cancellation" ? undefined : false);
    expect(await facts(database, "one")).toEqual(cancelled);
    const { rows } = await asAdmin("SELECT * FROM dbos.workflow_output WHERE workflow_uuid = 'one'", database);
    expect(rows).toEqual([]);
  },
);

/** Let another workflow wait for the run as the library has it wait, and answer when it is due. */
async function waiting({ database, enqueue }: Unlaunched) {
  await enqueue("waiter");
  const parked = `status = 'SUSPENDED', suspend_key = '${resultSuspendKey("one")}', delay_until_epoch_ms = 9e15::bigint`;
  await change(database, "waiter", parked);
  await change(database, "one", "result_waiter_ids = ARRAY['waiter']");
  return async () => Number((await storedRun(database, "waiter"))?.delay_until_epoch_ms);
}

it("a decision that fails takes the library's cancellation back, with the wake-up of who waits for the run", async () => {
  const world = await asked();
  const { database } = world;
  const dueAt = await waiting(world);
  const before = await storedRun(database, "one");
  const refusal = "ALTER TABLE quasit_run_cancellation ADD CONSTRAINT refusal CHECK (resolution <> 'confirmed')";
  await asAdmin(refusal, database);
  // The library's statement went before what is refused here, or the test would show nothing.
  const cancelWorkflows = world.library.cancelWorkflows.bind(world.library);
  let seen: unknown;
  world.library.cancelWorkflows = async (...given) => {
    await cancelWorkflows(...given);
    const { rows } = (await given[3]?.query("SELECT status FROM dbos.workflow_status WHERE workflow_uuid = 'one'")) ?? {
      rows: [],
    };
    seen = rows[0];
  };
  const decide = () => reconcileCancellation(decidingHost(world), "one", unhurried());
  await expect(decide()).rejects.toThrow("Database request failed");
  expect(seen).toEqual({ status: "CANCELLED" });
  expect(await storedRun(database, "one")).toEqual(before);
  expect(await facts(database, "one")).toEqual(going);
  expect(await dueAt()).toBe(9e15);
  await asAdmin("ALTER TABLE quasit_run_cancellation DROP CONSTRAINT refusal", database);
  expect(await decide()).toMatchObject({ resolution: "confirmed" });
  expect(await facts(database, "one")).toEqual(cancelled);
  expect(await dueAt()).toBe(0);
});

it("a decision whose commit is not answered is looked up, and made again only if it was lost", async () => {
  for (const fate of ["unanswered", "unsent"] as const) {
    const world = await asked();
    const { database, pool, library } = world;
    // The first commit is of the look for the request.
    const sessions = losingCommits(pool, ["answered", fate]);
    const cancelWorkflows = vi.spyOn(library, "cancelWorkflows");
    const host = decidingHost(world, { sessions });
    const decided = await reconcileCancellation(host, "one", unhurried());
    expect(decided).toMatchObject({ actor: "ada", resolution: "confirmed" });
    expect(cancelWorkflows).toHaveBeenCalledTimes(fate === "unanswered" ? 1 : 2);
    expect(await facts(database, "one")).toEqual(cancelled);
    expect(host.closeGate).toHaveBeenCalledOnce();
  }
});

it("a decision that cannot be looked up either fails as unknown, and the next one finds what was stored", async () => {
  const world = await asked();
  const { database, pool } = world;
  const sessions = losingCommits(pool, ["answered", "unanswered", "unanswered"]);
  const unknown = reconcileCancellation(decidingHost(world, { sessions }), "one", unhurried());
  await expect(unknown).rejects.toThrow(UnknownCommitError);
  const ended = await storedRun(database, "one");
  expect(ended?.status).toBe("CANCELLED");
  const next = await reconcileCancellation(decidingHost(world), "one", unhurried());
  expect(next).toMatchObject({ resolution: "confirmed" });
  expect(await storedRun(database, "one")).toEqual(ended);
});

it("a decision waits for a session of the library before it locks the run, not while it holds it", async () => {
  const world = await asked();
  const { database, library } = world;
  // None is left, and the library does not know yet what kind of database it has.
  const taken = await Promise.all(Array.from({ length: library.pool.options.max }, () => library.pool.connect()));
  const deciding = reconcileCancellation(decidingHost(world), "one", unhurried());
  await expect.poll(() => library.pool.waitingCount).toBe(1);
  const unlocked = "SELECT FROM dbos.workflow_status WHERE workflow_uuid = 'one' FOR UPDATE SKIP LOCKED";
  const { rowCount } = await asAdmin(unlocked, database);
  for (const session of taken) {
    session.release();
  }
  expect(rowCount).toBe(1);
  expect(await deciding).toMatchObject({ resolution: "confirmed" });
});

it("nothing is confirmed when the library did not cancel, whatever it answered", async () => {
  const world = await asked();
  const library = { isCockroach: () => Promise.resolve(false), cancelWorkflows: () => Promise.resolve() };
  await expect(reconcileCancellation(decidingHost(world, { library }), "one", unhurried())).rejects.toThrow(
    "The library did not cancel the run",
  );
  expect(await facts(world.database, "one")).toEqual(going);
});

it("a decision that is given up while the library does not answer lets go of the run", async () => {
  const world = await asked();
  const { database } = world;
  const givenUp = new AbortController();
  const library = {
    isCockroach: () => Promise.resolve(false),
    cancelWorkflows: () => {
      givenUp.abort(new Error("given up"));
      return new Promise<never>(() => undefined);
    },
  };
  await expect(reconcileCancellation(decidingHost(world, { library }), "one", givenUp.signal)).rejects.toThrow(
    "given up",
  );
  expect(await facts(database, "one")).toEqual(going);
  expect(await reconcileCancellation(decidingHost(world), "one", unhurried())).toMatchObject({
    resolution: "confirmed",
  });
});
