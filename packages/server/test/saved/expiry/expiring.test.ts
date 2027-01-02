import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, it, onTestFinished, vi } from "vitest";

import { dismissNotice } from "../../../dist/runs/notices/dismiss.js";
import { acceptDismissal } from "../../../src/runs/notices/dismissal/command.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import { losingCommits } from "../../support/durable/commits.js";
import { decisions, holdLock } from "../../support/durable/decisions.js";
import { principal } from "../../support/durable/saves.js";
import { producer } from "../../support/saved/body-streams.js";
import { expired, expiring, isGone, leftOf, whole } from "../../support/saved/expiring.js";
import { askToStop } from "../../support/saved/occupying.js";
import { type RunningWorkspace, runningWorkspace, startOf } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };
const went = (count: number) => ({ level: "info", msg: "old runs deleted", count });
const failed = { level: "error", msg: "old runs not deleted", code: "expiry_unavailable" };

const failure = `INSERT INTO quasit_failure_event (kind, subject, episode, reason, occurred_at, failed_task_id, task)
  VALUES ('run', $1, 1, 'failed', 5, 'id', 'single')`;
const request = "INSERT INTO quasit_run_cancellation VALUES ($1, 'ada', 5)";

const allowing = () => Promise.resolve(true);

async function dismissed({ stores, requesting, stamp }: RunningWorkspace, subject: string) {
  const { requestId } = await stamp();
  const body = JSON.stringify({ requestId, failure: { kind: "run", subject, episode: "1" }, reason: "Known" });
  const input = { signal: new AbortController().signal, stream: producer([body]).stream };
  const command = await acceptDismissal(new BodyReader(), input, principal);
  const { receiptKey } = requesting;
  return dismissNotice({ decide: stores.decide, receiptKey, mayOperate: allowing, mayReadRun: allowing }, command);
}

/** What is owed of a run, each with what settles it. */
const owed: Record<string, readonly [owe: string, settle: string]> = {
  "a look at its end": [
    "UPDATE quasit_run_admission SET ended_seen_at = NULL WHERE run_id = $1",
    "UPDATE quasit_run_admission SET ended_seen_at = 1 WHERE run_id = $1",
  ],
  "a decision of its failure": [
    failure,
    "INSERT INTO quasit_notice (kind, subject, episode, disposition, decided_at, suppression) VALUES ('run', $1, 1, 'suppressed', 5, 'disabled')",
  ],
  "an answer to who cancels it": [request, "UPDATE quasit_run_cancellation SET resolution = 'lost' WHERE run_id = $1"],
  "its place in its automation": [
    "INSERT INTO quasit_workflow_occupancy VALUES ('w', 'run', $1, 'draining', 0, NULL, 5)",
    "UPDATE quasit_workflow_occupancy SET end_at = 6 WHERE execution_id = $1",
  ],
  "a day since it left its automation": [
    `INSERT INTO quasit_workflow_occupancy
      VALUES ('w', 'run', $1, 'running', 0, NULL, 5, extract(epoch FROM now()) * 1000)`,
    "UPDATE quasit_workflow_occupancy SET end_at = end_at - 86400000 WHERE execution_id = $1",
  ],
};

/** The host decides a pending request by itself, for which it locks the run first. It waits until this is released. */
const holdDecision = ({ url }: RunningWorkspace, runId: string) =>
  holdLock(url, `SELECT FROM dbos.workflow_status WHERE workflow_uuid = '${runId}' FOR UPDATE`);

/** Begin to delete, and never go on once the library is to delete the runs, or has deleted them. */
async function cutOff(workspace: RunningWorkspace, hasDeleted: boolean) {
  const { promise, reject } = Promise.withResolvers<never>();
  const isReached = Promise.withResolvers<undefined>();
  const deleteWorkflows = async (...given: Parameters<typeof DBOS.deleteWorkflows>) => {
    await (hasDeleted && DBOS.deleteWorkflows(...given));
    isReached.resolve(undefined);
    return promise;
  };
  expiring(workspace, { library: { deleteWorkflows } });
  onTestFinished(() => {
    reject(new Error("The test is over"));
  });
  await isReached.promise;
}

withPostgres("the deletion of old runs", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("leaves a run of which something is owed until that is settled, and holds up none for it", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const names = Object.keys(owed);
    const [active = "", ...others] = await expired(workspace, names.length + 2);
    const free = others.pop() ?? "";
    const asked = others[names.indexOf("an answer to who cancels it")] ?? "";
    const decision = await holdDecision(workspace, asked);
    for (const [index, name] of names.entries()) {
      await workspace.pool.query(owed[name]?.[0] ?? "", [others[index]]);
    }
    const underWay = new Set([active]);
    const { look } = expiring(workspace, { isUnderWay: runId => underWay.has(runId) });
    const left = [active, ...others];
    const states = () => Promise.all(left.map(runId => leftOf(workspace, runId)));
    await isGone(workspace, free);
    expect(await states()).toEqual(left.map(() => whole));
    for (const [index, name] of names.entries()) {
      await workspace.pool.query(owed[name]?.[1] ?? "", [others[index]]);
      await (others[index] === asked && decision.release());
      look();
      await isGone(workspace, others[index] ?? "", name);
      left.splice(1, 1);
      expect(await states(), name).toEqual(left.map(() => whole));
    }
    underWay.clear();
    look();
    await isGone(workspace, active, "the end of its execution");
  });

  it.each([
    { point: "after the mark", hasDeleted: false },
    { point: "after the library deleted", hasDeleted: true },
  ])("is finished by the next start if it is cut off $point", async ({ hasDeleted }) => {
    const workspace = await runningWorkspace(url(), opening);
    const [runId = ""] = await expired(workspace, 1);
    await workspace.pool.query(failure, [runId]);
    await dismissed(workspace, runId);
    await cutOff(workspace, hasDeleted);
    const between = { inLibrary: !hasDeleted, admission: "marked" };
    expect(await leftOf(workspace, runId)).toEqual(between);

    const again = await workspace.prepared(startOf(workspace, "single"), runId);
    await expect(workspace.admit(again)).rejects.toThrow("Database request failed");
    expect(await askToStop(workspace, runId)).toEqual({ kind: hasDeleted ? "unknown" : "ended" });
    expect(await dismissed(workspace, runId)).toMatchObject({ result: { disposition: "dismissed" } });
    expect(await leftOf(workspace, runId)).toEqual(between);
    expiring(workspace);
    await isGone(workspace, runId);
  });

  it.each([
    {
      ...{ what: "failure", owe: failure, decide: dismissed },
      ...{ answer: { state: "completed" }, late: { reason: "unknown" } },
    },
    {
      ...{ what: "cancellation", owe: request, answer: { kind: "recorded" }, late: { kind: "unknown" } },
      decide: async (workspace: RunningWorkspace, runId: string) => {
        await workspace.pool.query(owed["an answer to who cancels it"]?.[1] ?? "", [runId]);
        return askToStop(workspace, runId);
      },
    },
  ])("gives way to a $what that comes before the mark, which finds no run once it comes after", async one => {
    const { owe, decide, answer, late } = one;
    const workspace = await runningWorkspace(url(), opening);
    const [runId = ""] = await expired(workspace, 1);
    const holder = await holdLock(workspace.url, "SELECT FROM quasit_run_admission FOR UPDATE");
    const first = expiring(workspace);
    await holder.blocked();
    const decision = await holdDecision(workspace, runId);
    await workspace.pool.query(owe, [runId]);
    await holder.release();
    await first.close();
    expect(await leftOf(workspace, runId)).toEqual(whole);
    await decision.release();
    expect(await decide(workspace, runId)).toMatchObject(answer);
    expiring(workspace);
    await isGone(workspace, runId);
    expect(await decide(workspace, runId)).toMatchObject(late);
  });

  it("leaves a marked run whose row somebody holds until it is free, and holds up none for it", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const [held = "", ...others] = (await expired(workspace, 3)).sort();
    // The weakest lock that a delete waits for.
    const row = `SELECT FROM dbos.workflow_status WHERE workflow_uuid = '${held}' FOR KEY SHARE`;
    const holder = await holdLock(workspace.url, row);
    const { look, log } = expiring(workspace);
    for (const runId of others) {
      await isGone(workspace, runId);
    }
    await expect.poll(() => log, patience).toEqual([went(2), failed]);
    expect(await leftOf(workspace, held)).toEqual({ inLibrary: true, admission: "marked" });
    await holder.release();
    look();
    await isGone(workspace, held);
  });

  it("does not mark a run again after an unknown commit once it is closed", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const [runId = ""] = await expired(workspace, 1);
    const closing = Promise.withResolvers<undefined>();
    const sessions = losingCommits(workspace.pool, ["answered", "answered", "unsent"], () => {
      closing.resolve(close().then(() => undefined));
      return Promise.reject(new Error("Connection terminated unexpectedly"));
    });
    const { close } = expiring(workspace, { sessions });
    await closing.promise;
    expect(await leftOf(workspace, runId)).toEqual(whole);
  });

  it("begins nothing more once it is closed, which waits for what is under way", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const [runId = ""] = await expired(workspace, 1);
    const { promise: isLetGo, resolve: letGo } = Promise.withResolvers<undefined>();
    const deleteWorkflows = vi.fn<typeof DBOS.deleteWorkflows>(async (...given) => {
      await isLetGo;
      await DBOS.deleteWorkflows(...given);
    });
    const { close, log } = expiring(workspace, { library: { deleteWorkflows } });
    await expect.poll(() => deleteWorkflows.mock.calls.length, patience).toBe(1);
    const closed = vi.fn<() => void>();
    const closing = Promise.all([close(), close()]).then(closed);
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(closed).not.toHaveBeenCalled();
    letGo(undefined);
    await closing;
    expect(await leftOf(workspace, runId)).toEqual({ inLibrary: false, admission: "marked" });
    expect(log).toEqual([]);
  });

  it("is tried again until the library has nothing of a run, and tells once that it failed", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const [runId = ""] = await expired(workspace, 1);
    const deleteWorkflows = vi
      .fn<typeof DBOS.deleteWorkflows>((...given) => DBOS.deleteWorkflows(...given))
      .mockRejectedValueOnce(new Error("sentinel"))
      .mockResolvedValueOnce(undefined);
    const { look, log } = expiring(workspace, { library: { deleteWorkflows } });
    for (const attempt of [1, 2]) {
      await expect.poll(() => deleteWorkflows.mock.calls.length, patience).toBe(attempt);
      expect(await leftOf(workspace, runId)).toEqual({ inLibrary: true, admission: "marked" });
      look();
    }
    await isGone(workspace, runId);
    await expect.poll(() => log, patience).toEqual([failed, went(1)]);
  });
});
