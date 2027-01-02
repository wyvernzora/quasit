import { setTimeout as sleep } from "node:timers/promises";

import { Cron } from "croner";
import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { durableProcess } from "../../support/durable/child.js";
import { isFree, startOfAutomation } from "../../support/saved/occupying.js";
import { token } from "../../support/saved/operations.js";
import { carryingOut, queued, runningWorkspace } from "../../support/saved/run-host.js";
import {
  holdingPreparation,
  never,
  ofLook,
  ofPreparation,
  schedulesOf,
  secondsFromNow,
  setLongAgo,
  slotsOf,
} from "../../support/saved/scheduling.js";
import { epoch, startingWorkspace, type StartingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };
const cron = (text: string) => ({ producer: { kind: "schedule", cron: text, timezone: "UTC" } });

/** The line of a slot for which a run was started. */
const started = (automation: string, at: number) => ({
  ...{ level: "info", msg: "run started", automation, at: new Date(at).toISOString() },
  runId: expect.any(String) as string,
});

/** Each has the line that the log is told of the slot, beside the automation and the time, and what is stored of it. */
const hindrances = [
  {
    what: "is occupied",
    happen: (workspace: StartingWorkspace) => queued(workspace, startOfAutomation(workspace)),
    line: { level: "info", msg: "tick skipped", reason: "busy" },
    stored: { disposition: "busy", reason: null },
  },
  {
    what: "may not start its task",
    happen: ({ pool }: StartingWorkspace) => pool.query("DELETE FROM quasit_secrets"),
    line: { level: "error", msg: "run refused", error: "unavailable" },
    stored: { disposition: "refused", reason: "unavailable" },
  },
  {
    what: "needs a connection that turns out not to be built",
    happen: async ({ change, notInstalled }: StartingWorkspace) => {
      await change([{ ...token, value: "second value" }]);
      // Once the slot waits for it.
      void sleep(2_000).then(notInstalled);
    },
    line: { level: "error", msg: "run refused", error: "unavailable" },
    stored: { disposition: "refused", reason: "unavailable" },
  },
  {
    what: "waits for a connection until the time is too long ago",
    happen: ({ change }: StartingWorkspace) => change([{ ...token, value: "second value" }]),
    age: 27,
    line: { level: "error", msg: "tick skipped", reason: "late" },
    stored: undefined,
  },
];

const changes = [
  { what: "is set anew", before: cron(never), change: {}, isStarted: true },
  { what: "is switched on", before: { enabled: false }, change: {}, isStarted: true },
  { what: "goes with its automation", before: { overlap: true }, change: undefined, isStarted: false },
];

withPostgres("the schedules of saved automations", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("start one run when a time comes, which is carried out and leaves its automation free", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { pool, setAutomation, taskOf, automationId } = workspace;
    await setAutomation({ taskId: taskOf("errand") });
    const { output } = await carryingOut(workspace);
    const at = secondsFromNow(3);
    const { log, looked } = schedulesOf(workspace, at);
    await looked();
    expect(log).toEqual([]);

    // Sooner than the longest pause would end.
    await expect.poll(() => log, { ...patience, timeout: 6_000 }).toEqual([started(automationId, at)]);
    const runId = String(log[0]?.runId);
    await expect(output(runId)).resolves.toMatchObject({ sent: {} });
    await isFree(workspace);
    await looked();
    expect((await pool.query("SELECT run_id FROM quasit_run_admission")).rows).toEqual([{ run_id: runId }]);
    expect(log).toHaveLength(1);
  });

  it.each(hindrances)("start nothing for an automation that $what", async ({ happen, age = 1, line, stored }) => {
    const workspace = await startingWorkspace(url(), opening);
    const { runs, automationId } = workspace;
    await happen(workspace);
    await setLongAgo(workspace);
    const before = await runs();
    const at = secondsFromNow(-age);
    const { log, looked } = schedulesOf(workspace, at);
    await looked();
    await expect
      .poll(() => log, patience)
      .toEqual([{ ...line, automation: automationId, at: new Date(at).toISOString() }]);
    expect(await slotsOf(workspace)).toEqual(stored ? [{ automationId, at, ...stored }] : []);
    expect(await runs()).toEqual(before);
  });

  it.each(changes)("go by what is live when a schedule $what", async ({ before, change, isStarted }) => {
    const workspace = await startingWorkspace(url(), opening);
    const { installing, setAutomation, automationId } = workspace;
    await setAutomation(before);
    // The automation that is to go would start before it does.
    await setLongAgo(workspace, isStarted);
    const at = secondsFromNow(-1);
    const { decisions: asked, log, looked } = schedulesOf(workspace, at);
    await looked();
    expect(asked()).toBe(0);

    await (change ? setAutomation(change) : installing({ op: "removeAutomation", automationId }));
    await setLongAgo(workspace);
    await looked();
    await expect.poll(() => log, patience).toEqual(isStarted ? [started(automationId, at)] : []);
    expect(asked()).toBe(isStarted ? 1 : 0);
  });

  it("wait for a connection that is being installed, and not for each other", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { change, installed, installing, requesting, taskOf, automationId } = workspace;
    const settings = { op: "setAutomation", enabled: true, input: {}, overlap: false, ...cron("0 8 * * *") };
    const sending = { ...settings, name: "sending", taskId: taskOf("greet") };
    const alone = { ...settings, name: "alone", taskId: taskOf("letters") };
    const [secondId = ""] = await installing(alone);
    // The slots are taken up in this order, so that the one that waits comes first.
    const [waiting = "", other = ""] = [automationId, secondId].sort();
    await installing({ ...sending, automationId: waiting }, { ...alone, name: "other", automationId: other });
    await setLongAgo(workspace);
    await change([{ ...token, value: "second value" }]);
    let isAsked = 0;
    const prepare: typeof requesting.gates.prepare = gates => {
      const preparation = requesting.gates.prepare(gates);
      isAsked += Number(!preparation);
      return preparation;
    };
    const at = secondsFromNow(-1);
    const { log } = schedulesOf(workspace, at, { gates: { ...requesting.gates, prepare } });
    await expect.poll(() => isAsked, patience).toBeGreaterThan(1);
    expect(log).toEqual([started(other, at)]);

    await installed();
    await expect.poll(() => log, patience).toEqual([started(other, at), started(waiting, at)]);
  });

  it("take a time that came while an earlier one of the automation was being decided", async () => {
    const workspace = await startingWorkspace(url(), opening);
    await setLongAgo(workspace);
    const { reads, isPreparing, letGo } = holdingPreparation(workspace);
    // Further apart than a time is good for, so that the first is given up by then.
    const at = secondsFromNow(-25);
    const next = at + 31_000;
    const seconds = [at, next].map(time => new Date(time).getUTCSeconds());
    const { log } = schedulesOf(workspace, new Cron(`${seconds.join()} * * * * *`), { reads });
    await isPreparing;
    await sleep(next + 500 - Date.now());
    letGo(undefined);
    const late = { level: "error", msg: "tick skipped", reason: "late" };
    await expect
      .poll(() => log, { ...patience, timeout: 5_000 })
      .toEqual([
        { ...late, automation: workspace.automationId, at: new Date(at).toISOString() },
        started(workspace.automationId, next),
      ]);
  });

  it("start one run however often the database fails", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { requesting, runs, automationId } = workspace;
    await setLongAgo(workspace);
    const failing = [ofLook, ofLook, ofPreparation];
    const reads: Queryable = {
      query: (text, values) => {
        if (failing[0] !== undefined && text.includes(failing[0])) {
          failing.shift();
          return Promise.reject(new Error("No answer"));
        }
        return requesting.reads.query(text, values);
      },
    };
    let asked = 0;
    const transact: typeof requesting.transact = async work => {
      asked += 1;
      if (asked === 2) {
        throw new Error("No answer");
      }
      const answer = await requesting.transact(work);
      if (asked === 3) {
        throw new UnknownCommitError(undefined);
      }
      return answer;
    };
    const at = secondsFromNow(-1);
    const { log } = schedulesOf(workspace, at, { reads, transact });
    const unread = { level: "error", msg: "schedules not read", code: "schedules_unavailable" };
    await expect.poll(() => log, patience).toEqual([unread, started(automationId, at)]);
    expect([failing, asked]).toEqual([[], 4]);
    expect(await runs()).toHaveLength(1);
  });

  it("start nothing again that a killed process has committed", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, runs } = workspace;
    await setLongAgo(workspace);
    const at = secondsFromNow(-1);
    const other = durableProcess();
    await other.ask("stalledSchedules", new Date(at).toISOString(), { url: pool.options.connectionString, epoch });
    await expect.poll(() => slotsOf(workspace), patience).toMatchObject([{ at, disposition: "admitted" }]);
    await other.kill();
    const { decisions: asked, log, looked } = schedulesOf(workspace, at);
    await looked();
    expect([asked(), log]).toEqual([0, []]);
    expect(await runs()).toMatchObject([{ status: "ENQUEUED", phase: "queued" }]);
  });

  it("decide nothing more once they close, and wait for what is being prepared", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { runs } = workspace;
    await setLongAgo(workspace);
    const { reads, isPreparing, letGo } = holdingPreparation(workspace);
    const { close, log } = schedulesOf(workspace, secondsFromNow(-1), { reads });
    await isPreparing;
    let hasClosed = false;
    const closing = Promise.all([close(), close()]).then(() => (hasClosed = true));
    await slotsOf(workspace);
    expect(hasClosed).toBe(false);
    letGo(undefined);
    await closing;
    expect([await slotsOf(workspace), await runs(), log]).toEqual([[], [], []]);
  });
});
