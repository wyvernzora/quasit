import { expect, it, vi } from "vitest";

import { deleteOldPolls } from "../../../src/store/polls/old.js";
import { reservePoll } from "../../../src/store/polls/reserve.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { asked, polledWorkspace, type PolledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const dayMs = 86_400_000;
const daysAgo = (days: number | null) => (days === null ? null : Date.now() - days * dayMs);

/** How many days ago each was decided, and how many it let go of its automation, or null if it did not. */
type Ages = Readonly<Record<string, readonly [decided: number | null, over: number | null]>>;

const needed: Ages = {
  undecided: [null, 31],
  "goes on": [31, null],
  "over for a minute": [31, 1 / 1440],
  "decided since": [29, 29],
  received: [31, 31],
};

/** Polls that were decided and let go of their automation so long ago, of which `received` still has its receipt. */
async function storedPolls({ end, pool, receive, reserved }: PolledWorkspace, ages: Ages) {
  await receive();
  for (const decisionId of Object.keys(ages)) {
    await reserved(timed({ decisionId, ...(decisionId === "received" && { origin: asked }) }));
    await end(decisionId);
  }
  for (const [id, [decided, over]] of Object.entries(ages)) {
    const decide = `UPDATE quasit_poll_attempt SET decided_at = $2,
      disposition = CASE WHEN $2::float8 IS NOT NULL THEN disposition END WHERE decision_id = $1`;
    await pool.query(decide, [id, daysAgo(decided)]);
    const release = "UPDATE quasit_workflow_occupancy SET start_at = 0, end_at = $2 WHERE execution_id = $1";
    await pool.query(release, [id, daysAgo(over)]);
  }
}

/** It fails where it has to wait. */
async function pass(session: Queryable) {
  await session.query("SET LOCAL lock_timeout = '2s'");
  return deleteOldPolls(session, { keptMs: 30 * dayMs, limit: 1 });
}

withPostgres("the deletion of old polls", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("takes the oldest first with what they occupied, but for those that are still needed", async () => {
    const workspace = await polledWorkspace(url(), opening);
    await storedPolls(workspace, { later: [31, 31], earlier: [32, 32], ...needed });
    const { asRival, pool, reserve } = workspace;
    const retry = timed({ decisionId: "received", origin: asked });
    const answer = await reserve(retry);
    expect(answer).toMatchObject({ state: "recorded", poll: { disposition: "empty" } });

    const left = `SELECT decision_id AS poll, execution_id AS occupied FROM quasit_poll_attempt
      FULL JOIN quasit_workflow_occupancy ON execution_id = decision_id ORDER BY reserved_at`;
    const both = (...ids: string[]) => ids.map(id => ({ poll: id, occupied: id }));
    expect(await asRival(pass)).toBe(1);
    expect((await pool.query(left)).rows).toEqual(both("later", ...Object.keys(needed)));
    expect([await asRival(pass), await asRival(pass)]).toEqual([1, 0]);
    expect((await pool.query(left)).rows).toEqual(both(...Object.keys(needed)));
    expect(await reserve(retry)).toEqual(answer);
    await pool.query("DELETE FROM quasit_command_receipt");
    expect([await asRival(pass), await asRival(pass)]).toEqual([1, 0]);
  });

  it("waits for no poll that is being reserved or decided, and leaves both", async () => {
    const workspace = await polledWorkspace(url(), opening);
    const { asRival, decide, polls, present } = workspace;
    await storedPolls(workspace, { one: [32, 32], other: [31, 31] });
    const gone: number[] = [];
    const reserving = await asRival(async session => {
      const answer = await reservePoll(session, timed(), present);
      gone.push(await asRival(pass));
      return answer;
    });
    const { owner } = reserving as Extract<typeof reserving, { state: "reserved" }>;
    const available = async () => {
      gone.push(await asRival(pass));
      return { kind: "open" } as const;
    };
    const batch = { kind: "returned", items: [1] } as const;
    expect(await decide(owner, batch, { available })).toMatchObject({ state: "decided" });
    expect(gone).toEqual([1, 1]);
    expect(await polls()).toMatchObject([{ id: "poll-1", disposition: "admitted" }]);
  });

  it("counts each poll once where two delete at once", async () => {
    const workspace = await polledWorkspace(url(), opening);
    await storedPolls(workspace, { one: [32, 32], other: [31, 31] });
    const { asRival, polls } = workspace;
    const gone = await asRival(async session => [await pass(session), await asRival(pass), await asRival(pass)]);
    expect([gone, await polls()]).toEqual([[1, 1, 0], []]);
  });
});
