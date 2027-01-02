import { expect, it, vi } from "vitest";

import type { Json } from "@quasit/core";

import type { LivePoll } from "../../../src/store/polls/live.js";
import type { PollRequest } from "../../../src/store/polls/reserve.js";
import { reservePoll } from "../../../src/store/polls/reserve.js";
import { retireReceipts } from "../../../src/store/saved/receipts/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { asked, evidence, polledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const running = { state: "recorded", poll: { id: "poll-1", automationId: "automation-1", disposition: "running" } };
const helper = { evidence: { ...evidence, sourceClosureDigest: "closure-2" } };
const refused = (reason: string) => ({ state: "refused", reason });

interface Case {
  readonly what: string;
  /** What a poll before returned. */
  readonly cursor?: Json;
  readonly sql?: string;
  readonly live?: Partial<LivePoll>;
  readonly ask?: Partial<PollRequest>;
  readonly expected: object;
}

const guardWith = (change: string) => `UPDATE quasit_workflow_guard SET ${change}`;
const runs = `INSERT INTO quasit_workflow_occupancy
  VALUES ('automation-1', 'run', 'run-1', 'running', 0, NULL, 1, NULL)`;

const refusals: Case[] = [
  { what: "an automation that never was", ask: { automationId: "other" }, expected: refused("unknown") },
  { what: "an automation that was removed", sql: guardWith("retired = true"), expected: refused("unknown") },
  { what: "an action changed and changed back", sql: guardWith("action_generation = 5"), expected: refused("stale") },
  { what: "a timer that was replaced", sql: guardWith("timer_generation = 6"), expected: refused("stale") },
  { what: "a timer that is off", live: { enabled: false }, expected: refused("disabled") },
  { what: "a run without overlap", sql: runs, expected: refused("busy") },
  {
    ...{ what: "a changed helper after the cursor null", cursor: null, live: helper },
    expected: {
      state: "unconfirmed",
      reuse: { kind: "changed", changed: ["sourceClosureDigest"], requires: "choice" },
    },
  },
];

const reserved: (Case & { readonly progress: object })[] = [
  {
    what: "a changed helper before any cursor",
    live: helper,
    expected: { state: "reserved", owner: { cursor: "1" } },
    progress: { revision: "1", closure: "closure-2", cursor: undefined },
  },
  {
    what: "another target",
    ...{ cursor: 500, live: { binding: "bound anew", targetId: "inbox/other" } },
    expected: { state: "reserved", owner: { cursor: "0", binding: "bound anew" }, cursor: 500 },
    progress: { revision: "0", closure: "closure-1", cursor: 500 },
  },
  {
    what: "a command while the timer is off",
    ...{ live: { enabled: false }, ask: { origin: asked } },
    expected: { state: "reserved", owner: { origin: "request", cursor: "0" } },
    progress: { revision: "0", closure: "closure-1", cursor: undefined },
  },
];

withPostgres("the reservation of a poll", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An automation that was polled before, and the change that the case makes. */
  async function changedWorkspace({ cursor, sql, live }: Case) {
    const workspace = await polledWorkspace(url(), opening);
    expect(await workspace.reserve(timed({ decisionId: "poll-0" }))).toMatchObject({ state: "reserved" });
    await workspace.end("poll-0");
    await (cursor !== undefined && workspace.returned(cursor));
    await workspace.pool.query(sql ?? "");
    await workspace.receive();
    workspace.change(live ?? {});
    return workspace;
  }

  it.each(refusals)("is refused for $what, and writes nothing", async given => {
    const { reserve, rows } = await changedWorkspace(given);
    const before = await rows();
    expect(await reserve(timed(given.ask))).toEqual(given.expected);
    expect(await rows()).toEqual(before);
  });

  it.each(reserved)("is made for $what", async given => {
    const { reserve, progress, occupied } = await changedWorkspace(given);
    expect(await reserve(timed(given.ask))).toMatchObject(given.expected);
    expect(await progress()).toMatchObject(given.progress);
    expect(await occupied()).toContainEqual({ id: "poll-1", phase: "poll", isOpen: true });
  });

  it("is refused where what is live lets the automation poll nothing", async () => {
    const { live, reserve } = await polledWorkspace(url(), opening);
    live.now = undefined;
    expect(await reserve()).toEqual(refused("unavailable"));
  });

  it.each([
    ["the same poll", "poll-1", running],
    ["another poll", "poll-2", refused("busy")],
  ])("is won by one of two that ask at once for %s", async (_, decisionId, expected) => {
    const { asRival, present, polls } = await polledWorkspace(url(), opening);
    const asking = (request: PollRequest) => asRival(session => reservePoll(session, request, present));
    const answers = await Promise.all([asking(timed()), asking(timed({ decisionId }))]);
    const winner = answers.find(({ state }) => state === "reserved");
    expect(winner).toMatchObject({ owner: { kind: "poll", generation: "0", action: "3" } });
    expect(answers.filter(answer => answer !== winner)).toEqual([expected]);
    expect(await polls()).toHaveLength(1);
  });

  it.each([
    ["only the answer to its commit was lost, though the automation changed since", true, running],
    ["its commit never arrived", false, { state: "reserved", owner: { id: "poll-1" } }],
  ])("is told to the next owner when %s", async (_, arrives, expected) => {
    const { loseCommit, reserve, takeOver, pool } = await polledWorkspace(url(), opening);
    await loseCommit(arrives, reserve);
    const next = await takeOver();
    await (arrives && pool.query(guardWith("action_generation = 5")));
    expect(await reserve(timed(), next.stores)).toMatchObject(expected);
  });

  it("outlives the receipt of its command, which stays while the command is pending", async () => {
    const { receive, reserve, pool, polls, asRival } = await polledWorkspace(url(), opening);
    await receive();
    await reserve(timed({ origin: asked }));
    const link = "SELECT restore_epoch AS epoch, request_id AS request FROM quasit_poll_attempt";
    await asRival(session => retireReceipts(session, "0", 2));
    expect((await pool.query(link)).rows).toEqual([{ epoch: "0", request: "request-1" }]);
    await pool.query("UPDATE quasit_command_receipt SET result = 'started'");
    await asRival(session => retireReceipts(session, "0", 2));
    expect((await pool.query(link)).rows).toEqual([{ epoch: "0", request: null }]);
    expect(await polls()).toHaveLength(1);
  });
});
