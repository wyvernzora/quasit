import { expect, it, vi } from "vitest";

import { holdOwner, OwnerLostError } from "../../../dist/durable/changes/owner.js";
import { holdPoll } from "../../../src/store/polls/hold.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { asked, evidence, polledWorkspace, type PolledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const guardWith = (change: string) => (world: PolledWorkspace) =>
  world.pool.query(`UPDATE quasit_workflow_guard SET ${change}`);

const losses: [string, (world: PolledWorkspace, owner: Awaited<ReturnType<PolledWorkspace["reserved"]>>) => unknown][] =
  [
    ["it is to stop", ({ stop }) => stop("poll-1")],
    ["it is decided", ({ decide }, owner) => decide(owner, { kind: "failed", error: "timeout" }, { settled: false })],
    ["its action changed", guardWith("action_generation = 5")],
    ["its timer changed", guardWith("timer_generation = 6")],
    [
      "its cursor was cleared",
      async ({ change, choose, observed, returned }) => {
        await returned(500);
        change({ evidence: { ...evidence, sourceClosureDigest: "closure-2" } });
        expect(await choose("clear", await observed())).toMatchObject({ kind: "chosen" });
      },
    ],
    ["another server took over", ({ pool }) => pool.query("UPDATE quasit_workspace SET owner_generation = 1")],
  ];

withPostgres("the owner of a poll", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is held for a timer and for a command, and nobody is with another token", async () => {
    const { asRival, receive, reserved, end } = await polledWorkspace(url(), opening);
    await receive();
    const timer = await reserved();
    await asRival(session => holdOwner(session, timer, holdPoll));
    const guess = { ...timer, reservation: "guessed" };
    await expect(asRival(session => holdOwner(session, guess, holdPoll))).rejects.toThrow(OwnerLostError);
    await end("poll-1");
    const command = await reserved(timed({ decisionId: "poll-2", origin: asked }));
    await asRival(session => holdOwner(session, command, holdPoll));
  });

  it.each(losses)("is lost once %s", async (_, happen) => {
    const world = await polledWorkspace(url(), opening);
    const owner = await world.reserved();
    await happen(world, owner);
    await expect(world.asRival(session => holdOwner(session, owner, holdPoll))).rejects.toThrow(OwnerLostError);
  });

  it("keeps its poll undecided until the change that it makes is committed", async () => {
    const { asRival, pool, reserved, decide, polls } = await polledWorkspace(url(), opening);
    const owner = await reserved();
    const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
    const { deciding } = await asRival(async session => {
      await holdOwner(session, owner, holdPoll);
      const decision = decide(owner, { kind: "failed", error: "timeout" });
      await expect.poll(async () => (await pool.query(waiting)).rowCount, { timeout: 10_000 }).toBe(1);
      expect(await polls()).toMatchObject([{ disposition: null }]);
      return { deciding: decision };
    });
    expect(await deciding).toMatchObject({ state: "decided" });
  });
});
