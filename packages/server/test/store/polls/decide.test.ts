import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import type { LivePoll } from "../../../src/store/polls/live.js";
import type { PollTarget } from "../../../src/store/polls/decide.js";
import type { PollRequest } from "../../../src/store/polls/reserve.js";
import type { PollResult } from "../../../src/triggers/progress/outcome.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { asked, evidence, polledWorkspace, type PolledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const batch: PollResult = { kind: "returned", items: [{ id: 1 }], cursor: 501 };
const timeout: PollResult = { kind: "failed", error: "timeout" };
const refusing: PollTarget["available"] = () => Promise.resolve({ kind: "refused", error: "invalid" });
const running = `INSERT INTO quasit_workflow_occupancy
  VALUES ('automation-1', 'run', 'run-0', 'running', 0, NULL, 1, NULL)`;
const failing = `INSERT INTO quasit_failure_episode
  VALUES ('source_failure', 'automation-1', 1, true), ('target_refusal', 'automation-1', 1, true)`;

const unread = { revision: "0", cursor: 500, polled: false };
const read = (cursor: unknown) => ({ revision: "1", cursor, polled: true });
const kept = { ...unread, polled: true };
const ill = { source: true, target: true };

/** Each begins after the cursor 500. */
const ends = [
  {
    ...{ what: "a batch with the cursor null", before: failing, result: { ...batch, cursor: null } },
    ...{ poll: { disposition: "admitted" }, progress: read(null), health: { source: false, target: false } },
  },
  {
    ...{ what: "a batch without a cursor", before: "", result: { kind: "returned", items: [1] } },
    ...{ poll: { disposition: "admitted" }, progress: kept, health: { source: false, target: false } },
  },
  {
    ...{ what: "no items", before: failing, result: { ...batch, items: [] } },
    ...{ poll: { disposition: "empty" }, progress: read(501), health: { source: false, target: true } },
  },
  {
    ...{ what: "a batch whose target is refused", before: "", result: batch, available: refusing },
    ...{ poll: { disposition: "refused", reason: "invalid" }, progress: kept, health: { source: false, target: true } },
  },
  {
    ...{ what: "a batch while a run goes on", before: `${failing}; ${running}`, result: batch },
    ...{ poll: { disposition: "busy" }, progress: unread, health: ill },
  },
  {
    ...{ what: "a batch while a run goes on that it may overlap", before: running, result: batch, overlap: true },
    ...{ poll: { disposition: "admitted" }, progress: read(501), health: { source: false, target: false } },
  },
  {
    ...{ what: "a timeout", before: "", result: timeout },
    ...{ poll: { disposition: "failed", reason: "timeout" }, progress: kept, health: { source: true, target: false } },
  },
  {
    ...{ what: "a cursor that is too large to store", before: "", result: { ...batch, cursor: "x".repeat(2 ** 20) } },
    poll: { disposition: "failed", reason: "record_too_large" },
    ...{ progress: kept, health: { source: true, target: false } },
  },
] as const satisfies readonly { readonly result: PollResult; readonly [name: string]: unknown }[];

const guardWith = (change: string) => (world: PolledWorkspace) =>
  world.pool.query(`UPDATE quasit_workflow_guard SET ${change}`);
const liveWith = (change: Partial<LivePoll>) => (world: PolledWorkspace) => {
  world.change(change);
};

/** What happens while the source runs. */
const winners: [string, string, (world: PolledWorkspace) => unknown][] = [
  ["a stop", "cancelled", world => world.stop("poll-1")],
  ["an action changed and changed back", "superseded", guardWith("action_generation = 5")],
  ["another timer", "superseded", guardWith("timer_generation = 6")],
  ["a timer switched off", "superseded", liveWith({ enabled: false })],
  ["another binding", "superseded", liveWith({ binding: "bound anew" })],
  ["a changed helper", "superseded", liveWith({ evidence: { ...evidence, sourceClosureDigest: "closure-2" } })],
  ["a lost grant", "superseded", world => (world.live.now = undefined)],
];

withPostgres("the decision of a poll", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A poll that is reserved after the cursor 500, and the ID of the run that it could start. */
  async function reservedPoll(asking: Partial<PollRequest> = {}) {
    const world = await polledWorkspace(url(), opening);
    await world.receive();
    await world.reserved(timed({ decisionId: "poll-0" }));
    await world.end("poll-0");
    await world.returned(500);
    return { ...world, owner: await world.reserved(timed(asking)), runId: randomUUID() };
  }

  it.each(ends)("is made once for $what", async given => {
    const { pool, change, decide, owner, runId, progress, health, occupied, runs, rows, reserve } =
      await reservedPoll();
    await pool.query(given.before);
    change({ overlap: "overlap" in given });
    const target = { runId, ...("available" in given && { available: given.available }) };
    const started = given.poll.disposition === "admitted";
    const decided = {
      state: "decided",
      poll: { id: "poll-1", automationId: "automation-1", ...given.poll, ...(started && { runId }) },
    };
    expect(await decide(owner, given.result, target)).toEqual(decided);
    expect(await progress()).toMatchObject(given.progress);
    expect(await health()).toEqual(given.health);
    expect(await occupied()).toContainEqual({ id: "poll-1", phase: "poll", isOpen: false });
    expect((await occupied()).filter(one => (one as { id: string }).id === runId)).toEqual(
      started ? [{ id: runId, phase: "queued", isOpen: true }] : [],
    );
    expect(await runs(runId)).toBe(Number(started));
    const before = await rows();
    for (const result of [batch, timeout]) {
      expect(await decide(owner, result, target)).toEqual(decided);
    }
    expect(await reserve()).toEqual({ state: "recorded", poll: decided.poll });
    expect(await rows()).toEqual(before);
  });

  it.each(winners)("is lost to %s, which leaves the poll %s", async (_, disposition, happen) => {
    const world = await reservedPoll();
    const { decide, owner, runId, progress, health, occupied, runs } = world;
    await happen(world);
    const before = await progress();
    expect(await decide(owner, timeout, { runId, settled: false })).toEqual({ state: "pending" });
    expect(await decide(owner, batch, { runId })).toMatchObject({ state: "decided", poll: { disposition } });
    expect(await progress()).toEqual(before);
    expect(await health()).toEqual({ source: false, target: false });
    expect(await occupied()).toContainEqual({ id: "poll-1", phase: "poll", isOpen: false });
    expect(await runs(runId)).toBe(0);
  });

  it("of a poll that a command asked for does not depend on the timer", async () => {
    const world = await reservedPoll({ origin: asked });
    world.change({ enabled: false });
    await guardWith("timer_generation = 6")(world);
    expect(await world.decide(world.owner, batch)).toMatchObject({ poll: { disposition: "admitted" } });
  });

  it.each<[string, PollResult, boolean]>([
    ["has ended", batch, true],
    ["is known to be lost", { kind: "unknown", excluded: true, reconciled: true }, false],
  ])("that a source failed is made at once, and holds the automation until it %s", async (_, result, settled) => {
    const { decide, owner, runId, reserve, rows } = await reservedPoll();
    const failed = { state: "decided", poll: { disposition: "failed", reason: "timeout" } };
    const next = timed({ decisionId: "poll-2" });
    expect(await decide(owner, timeout, { runId, settled: false })).toMatchObject(failed);
    const before = await rows();
    expect(await decide(owner, batch, { runId, settled: false })).toMatchObject(failed);
    expect(await rows()).toEqual(before);
    expect(await reserve(next)).toEqual({ state: "refused", reason: "busy" });
    expect(await decide(owner, result, { runId, settled })).toMatchObject(failed);
    expect(await reserve(next)).toMatchObject({ state: "reserved", cursor: 500 });
  });

  it("keeps with a failure what the automation and its tasks are called by then", async () => {
    const { change, decide, owner, pool, reserved, told } = await reservedPoll();
    change({ name: "Post" });
    await pool.query(
      "INSERT INTO quasit_label (kind, id, name, actor, code_seq) VALUES ('set', 'inbox', 'post', 'someone', 0)",
    );
    await decide(owner, timeout);
    await decide(await reserved(timed({ decisionId: "poll-2" })), batch, { available: refusing });
    expect(await told()).toEqual([
      { failedTaskId: "inbox/claim", task: "post/reply", source: "post/new", name: "Post" },
      { failedTaskId: "inbox/answer", task: "post/reply", source: null, name: "Post" },
    ]);
  });

  it("waits for a gate that is closed, and is made once it opens, though the same was activated again", async () => {
    const { decide, owner, runId, rows, publish, progress } = await reservedPoll();
    const before = await rows();
    const available = () => Promise.resolve({ kind: "closed", waitUntil: Infinity } as const);
    expect(await decide(owner, batch, { runId, available })).toEqual({ state: "pending" });
    expect(await rows()).toEqual(before);
    await publish();
    expect(await decide(owner, batch, { runId })).toMatchObject({ poll: { disposition: "admitted", runId } });
    expect(await progress()).toMatchObject(read(501));
  });

  it("leaves nothing when its run cannot be queued, and can then be made", async () => {
    const { decide, owner, runId, rows, pool, runs } = await reservedPoll();
    await pool.query(failing);
    const before = await rows();
    const failure = new Error("The run cannot be queued");
    await expect(decide(owner, batch, { runId, enqueue: () => Promise.reject(failure) })).rejects.toBe(failure);
    expect(await rows()).toEqual(before);
    expect(await decide(owner, batch, { runId })).toMatchObject({ poll: { disposition: "admitted", runId } });
    expect(await runs(runId)).toBe(1);
  });

  it.each([
    ["found by the next owner when only the answer to its commit was lost", true],
    ["no longer made by the next owner when its commit never arrived", false],
  ])("is %s", async (_, arrives) => {
    const { loseCommit, decide, owner, runId, takeOver, pool, runs, polls } = await reservedPoll();
    await loseCommit(arrives, () => decide(owner, batch, { runId }));
    const { database } = await takeOver();
    await pool.query("UPDATE quasit_workspace SET owner_generation = owner_generation + 1");
    const again = await decide(owner, batch, { runId, database });
    expect(again).toMatchObject(arrives ? { state: "decided", poll: { runId } } : { state: "lost" });
    expect(await runs(runId)).toBe(Number(arrives));
    expect(await polls()).toContainEqual(
      arrives
        ? { id: "poll-1", disposition: "admitted", reason: null, runId }
        : { id: "poll-1", disposition: null, reason: null, runId: null },
    );
  });

  it("is not made by whoever has another token", async () => {
    const { decide, owner, rows } = await reservedPoll();
    const before = await rows();
    expect(await decide({ ...owner, reservation: "guessed" }, batch)).toEqual({ state: "lost" });
    expect(await rows()).toEqual(before);
  });
});
