import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { evidence, polledWorkspace, type PolledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const helper = { evidence: { ...evidence, sourceClosureDigest: "closure-2" } };
const account = { evidence: { ...evidence, account: "account-2" } };
const changedHelper = { kind: "changed", changed: ["sourceClosureDigest"], requires: "choice" };
const changedAccount = { kind: "changed", changed: ["account"], requires: "clear" };
const guard = "UPDATE quasit_workflow_guard SET action_generation = 5";
const next = timed({ decisionId: "poll-2" });

withPostgres("an operator's choice of the cursor", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An automation that was polled up to the cursor 500. */
  async function polled() {
    const world = await polledWorkspace(url(), opening);
    await world.reserved();
    await world.end("poll-1");
    await world.returned(500);
    return world;
  }

  it.each([
    { choice: "keep", what: "a changed helper", live: helper, reuse: changedHelper, closure: "closure-2", cursor: 500 },
    { choice: "clear", what: "another account", live: account, reuse: changedAccount, closure: "closure-1" },
  ] as const)("to $choice it lets a poll go on after $what", async ({ choice, live, reuse, closure, ...given }) => {
    const cursor = "cursor" in given ? given.cursor : undefined;
    const { change, observed, choose, progress, reserve, rows } = await polled();
    change(live);
    const before = await rows();
    expect(await reserve(next)).toEqual({ state: "unconfirmed", reuse });
    expect(await rows()).toEqual(before);
    const seen = await observed();
    expect(await choose(choice, seen)).toEqual({
      ...{ kind: "chosen", activationId: seen.live, at: expect.any(Number) as number },
      before: { stream: seen.savedStream, revision: 0n },
      after: { stream: seen.currentStream, revision: 1n },
    });
    expect(await progress()).toEqual({ revision: "1", closure, cursor, polled: false });
    const reserving = await reserve(next);
    expect(reserving).toMatchObject({ state: "reserved", owner: { cursor: "1" } });
    expect("cursor" in reserving ? reserving.cursor : undefined).toBe(cursor);
  });

  it.each<[string, (world: PolledWorkspace) => unknown]>([
    ["an action changed and changed back", ({ pool }) => pool.query(guard)],
    ["another activation", ({ publish }) => publish()],
    [
      "a changed helper",
      ({ change }) => {
        change(helper);
      },
    ],
  ])("is refused when it was made before %s", async (_, happen) => {
    const world = await polled();
    world.change(account);
    const seen = await world.observed();
    await happen(world);
    const before = await world.rows();
    expect(await world.choose("clear", seen)).toEqual({ kind: "refused", reason: "stale" });
    expect(await world.rows()).toEqual(before);
  });

  it("is refused once others were made, though all looks as it did, and each supersedes a poll", async () => {
    const { change, observed, choose, progress, reserved, decide } = await polled();
    const first = await observed();
    const owner = await reserved(next);
    change(helper);
    expect(await choose("keep", await observed())).toMatchObject({ kind: "chosen" });
    change({ evidence });
    expect(await choose("keep", await observed())).toMatchObject({ kind: "chosen", after: { revision: 2n } });
    expect({ ...(await observed()), cursorRevision: 0n }).toEqual(first);
    expect(await choose("keep", first)).toEqual({ kind: "refused", reason: "stale" });
    expect(await progress()).toMatchObject({ revision: "2", cursor: 500 });
    const late = await decide(owner, { kind: "returned", items: [1], cursor: 501 });
    expect(late).toMatchObject({ poll: { disposition: "superseded" } });
  });
});
