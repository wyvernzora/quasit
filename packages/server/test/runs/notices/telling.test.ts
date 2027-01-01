import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { notificationIdOf } from "../../../dist/runs/notices/notice.js";
import { keepTelling, type Telling } from "../../../dist/runs/notices/telling.js";
import { recordFailure } from "../../../src/runs/episodes/subject.js";
import type { FailureKey } from "../../../src/store/notices/events.js";
import { decisions } from "../../support/durable/decisions.js";
import {
  askToStop,
  killPoints,
  libraryRow,
  makeLate,
  scheduledRun,
  startOfWorkflow,
} from "../../support/saved/occupying.js";
import {
  carryingOut,
  launched,
  otherProcess,
  queued,
  type RunningWorkspace,
  startOf,
} from "../../support/saved/run-host.js";
import {
  failureCounts,
  lettersOf,
  republished,
  telling,
  tellingWith,
  tellingWorkspace,
} from "../../support/saved/telling.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };
const never = () => new Promise<never>(() => undefined);

const queuedThrowing = (workspace: RunningWorkspace) => queued(workspace, startOf(workspace, "throwing"));

/** Resolves once every run has ended and been looked at, and every failure is decided. */
const settled = (workspace: RunningWorkspace) =>
  expect
    .poll(async () => {
      const { stored, decided, unseen } = await failureCounts(workspace);
      return { unseen, undecided: stored - decided };
    }, patience)
    .toEqual({ unseen: 0, undecided: 0 });

async function reasonOf({ pool }: RunningWorkspace, runId: string) {
  const { rows } = await pool.query("SELECT reason FROM quasit_failure_event WHERE subject = $1", [runId]);
  return (rows as { reason: string }[])[0]?.reason;
}

type Given = Omit<Telling, "log">;

/** Where the server is killed that tells of a failure, what it has stored by then, and what it does if it looks at all. */
const kills = [
  { after: "the end of the run was stored", stored: 0, decided: 0 },
  {
    after: "the failure was stored",
    stored: 1,
    decided: 0,
    dying: (given: Given) => ({ ...given, prepare: never }),
  },
  {
    after: "the run that tells was queued",
    stored: 1,
    decided: 1,
    dying: (given: Given): Given => {
      let isPrepared = false;
      return {
        ...given,
        prepare: notification => {
          isPrepared = true;
          return given.prepare(notification);
        },
        transact: async work => {
          const result = await given.transact(work);
          return isPrepared ? never() : result;
        },
      };
    },
  },
];

/** Have the minute for which a failure waits pass within a second. */
function hurry() {
  const now = performance.now.bind(performance);
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now() * 60);
  onTestFinished(() => {
    clock.mockRestore();
  });
}

/** What goes wrong at first, and what the log is told until it is right. */
const troubles = [
  {
    trouble: "two transactions fail",
    lines: ["end of run not seen", "failure not decided"],
    troubled: (given: Given): Given => {
      hurry();
      let count = 0;
      const transact: Given["transact"] = work => {
        count += 1;
        // The first look at the end, and the decision after the second.
        return count % 2 === 1 && count < 4 ? Promise.reject(new Error("No database")) : given.transact(work);
      };
      return { ...given, transact };
    },
  },
  {
    trouble: "the library repeats a query for long",
    lines: ["ended runs not read"],
    troubled: (given: Given): Given => {
      const answered = sleep(6_000);
      const listWorkflows: Given["library"]["listWorkflows"] = async filter => {
        await answered;
        return given.library.listWorkflows(filter);
      };
      return { ...given, library: { listWorkflows } };
    },
  },
  {
    trouble: "the run went on again as it was looked at",
    lines: [],
    troubled: (given: Given): Given => {
      const listWorkflows = vi.fn(given.library.listWorkflows.bind(given.library));
      listWorkflows.mockImplementationOnce(async filter =>
        (await given.library.listWorkflows(filter)).map(run => ({ ...run, status: "PENDING" })),
      );
      return { ...given, library: { listWorkflows } };
    },
  },
];

const told = (event: string) => ({
  inputSchemaText: JSON.stringify({ type: "object", properties: { event: { type: "string", enum: [event] } } }),
});

withPostgres("the failure of a saved run", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceHere = () => tellingWorkspace(url(), opening);
  const tellingHere = ({ requesting }: RunningWorkspace) => tellingWith(requesting, opening.library());

  /** That of a run which ends so, queued before the runs are open, what is told has this reason, or nothing is told. */
  const isTold = (
    end: string,
    { status, reason }: { readonly status?: string; readonly reason?: string },
    queue: (workspace: RunningWorkspace) => Promise<string>,
  ) => {
    it(`is ${reason ? "told once" : "not told"} if the run ${end}`, async () => {
      const workspace = await workspaceHere();
      const runId = await queue(workspace);
      const { look } = telling(tellingHere(workspace));
      const { runs } = await launched(workspace, { onEnded: look });
      if (reason === "stopped_unknown") {
        // Before any run may begin, since this one could otherwise still find out by itself that its time is over.
        await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status });
      }
      runs.ready();
      await settled(workspace);
      expect((await libraryRow(workspace, runId))?.status).toBe(status);
      expect(await reasonOf(workspace, runId)).toBe(reason);

      expect(lettersOf(workspace, runId)).toHaveLength(reason ? 1 : 0);
    });
  };

  isTold("throws", { status: "ERROR", reason: "internal" }, queuedThrowing);

  isTold("was refused before it began", { status: "ERROR", reason: "run_damaged" }, async workspace => {
    const runId = await queued(workspace, startOf(workspace, "single"));
    await workspace.pool.query("UPDATE quasit_run_admission SET digest = repeat('0', 64)");
    return runId;
  });

  const unknown = { status: "CANCELLED", reason: "stopped_unknown" };
  isTold("was over in the queue while no process ran", unknown, async workspace => {
    const runId = await queued(workspace, startOf(workspace, "single"));
    await killPoints["before it is entered"](workspace, runId);
    const overdue = "UPDATE dbos.workflow_status SET workflow_deadline_epoch_ms = 1 WHERE workflow_uuid = $1";
    await workspace.pool.query(overdue, [runId]);
    return runId;
  });

  isTold("was interrupted after a call", { status: "ERROR", reason: "interrupted" }, async workspace => {
    const { present, calls } = workspace.server;
    const runId = await queued(workspace, startOf(workspace));
    present.onSend = never;
    const other = await otherProcess(workspace);
    await other.ask("ready");
    await expect.poll(() => calls.length, patience).toBe(1);
    await other.kill();
    present.onSend = () => Promise.resolve();
    return runId;
  });

  isTold("was stopped by an operator", { status: "CANCELLED" }, async workspace => {
    const runId = await queuedThrowing(workspace);
    await askToStop(workspace, runId);
    return runId;
  });

  isTold("was skipped", { status: "SUCCESS" }, async workspace => {
    const runId = await scheduledRun(workspace, "throwing");
    await makeLate(workspace, runId);
    return runId;
  });

  isTold("was a test", { status: "ERROR" }, async workspace => {
    const given = { input: {}, answers: [] };
    return queued(workspace, await provenTest(workspace, { root: workspace.taskOf("throwing"), given }));
  });

  isTold("is gone from the library", {}, async workspace => {
    const runId = await queued(workspace, startOf(workspace, "single"));
    await workspace.pool.query("DELETE FROM dbos.workflow_status WHERE workflow_uuid = $1", [runId]);
    return runId;
  });

  isTold("told of a failure and failed", { status: "ERROR" }, async workspace => {
    workspace.server.present.onSend = () => Promise.reject(new Error("No letters"));
    return notificationIdOf({ kind: "run", subject: await queuedThrowing(workspace), episode: "1" });
  });

  it.each(troubles)("is told after all if $trouble", async ({ lines, troubled }) => {
    const workspace = await workspaceHere();
    const runId = await queuedThrowing(workspace);
    await carryingOut(workspace);
    await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status: "ERROR" });
    const { log } = telling(troubled(tellingHere(workspace)));
    await settled(workspace);
    expect(lettersOf(workspace, runId)).toHaveLength(1);
    expect(log.map(({ msg }) => msg)).toEqual([...lines, "failure decided"]);
  });

  it.each(kills)("is told once if the server was killed after $after", async ({ dying, ...counts }) => {
    const workspace = await workspaceHere();
    const runId = await queuedThrowing(workspace);
    const other = await otherProcess(workspace);
    await other.ask("ready");
    await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status: "ERROR" });
    await other.kill();
    if (dying) {
      // It is never heard of again, as nothing is of a process that was killed.
      keepTelling({ ...dying(tellingHere(workspace)), log: () => undefined });
    }
    const { stored, decided } = counts;
    await expect.poll(() => failureCounts(workspace), patience).toMatchObject({ stored, decided });
    await opening.terminate(workspace.session);

    const { stores } = await workspace.takeOver();
    Object.assign(workspace.operating, { decide: stores.decide });
    const { look } = telling(tellingWith(workspace.requestingOn(stores), opening.library()));
    await carryingOut(workspace, { onEnded: look });
    await settled(workspace);
    expect(lettersOf(workspace, runId)).toMatchObject([{ event: "run failed" }]);
  });

  it("is told once the failure task is put right, and holds up no other until then", async () => {
    const workspace = await workspaceHere();
    const { server, setWorkflow, stores, taskOf, versionOf } = workspace;
    const refusing = { op: "editTask", ...told("connection broken") };
    const versionId = await republished(workspace, { name: "notify", versionId: versionOf("notify") }, refusing);
    const runId = await queuedThrowing(workspace);
    const { ask, blockers: blockersOf, log, look } = telling(tellingHere(workspace));
    const onEnded = vi.fn(() => {
      look();
      throw new Error("Nobody hears of it");
    });
    await carryingOut(workspace, { onEnded });
    const blockers = [{ code: "notice_mismatch", kind: "task", id: taskOf("notify") }];
    const failure: FailureKey = { kind: "run", subject: runId, episode: "1" };
    await expect.poll(() => blockersOf(failure), patience).toEqual(blockers);
    expect(onEnded).toHaveBeenCalled();

    // What is live is another then, so that both are decided, this one first.
    await setWorkflow({ name: "hourly" });
    await stores.decide(({ db }) => recordFailure(db, { kind: "connection", id: "c1", name: "mail" }, undefined));
    ask();
    await expect.poll(() => server.calls.map(({ input }) => input.event), patience).toEqual(["connection broken"]);
    expect(blockersOf(failure)).toEqual(blockers);

    await republished(workspace, { name: "notify", versionId }, { op: "editTask", ...told("run failed") });
    await expect.poll(() => lettersOf(workspace, runId), patience).toHaveLength(1);
    expect(blockersOf(failure)).toBeUndefined();
    const named = { kind: "run", runId, task: "throwing", reason: "internal" };
    const decided = { level: "info", msg: "failure decided", disposition: "admitted" };
    expect(log).toEqual([
      { level: "warn", msg: "failure not told yet", ...named, blockers: "notice_mismatch" },
      {
        ...decided,
        kind: "connection",
        connectionId: "c1",
        reason: "internal",
        notificationRunId: expect.any(String) as string,
      },
      { ...decided, ...named, notificationRunId: notificationIdOf(failure) },
    ]);
  });

  it("waits with others for one repair, which is looked for by one of them each time", async () => {
    const workspace = await workspaceHere();
    const fail = (id: string) =>
      workspace.stores.decide(({ db }) => recordFailure(db, { kind: "connection", id, name: id }, undefined));
    for (const id of ["unfit", "first", "second"]) {
      await fail(id);
    }
    const given = tellingHere(workspace);
    const asked: string[] = [];
    const present = { isBroken: true };
    const prepare: Telling["prepare"] = notification => {
      const { name = "" } = notification.notice as { name?: string };
      asked.push(name);
      if (name !== "unfit" && !present.isBroken) {
        return given.prepare(notification);
      }
      const code = name === "unfit" ? "input_refused" : "no_authority";
      return Promise.resolve({ blockers: [{ code, kind: "task", id: notification.taskId }] });
    };
    const { ask, blockers, log } = telling({ ...given, prepare });
    const waiting = () =>
      ["unfit", "first", "second", "later"].filter(subject => blockers({ kind: "connection", subject, episode: "1" }));
    await expect.poll(waiting, patience).toEqual(["unfit", "first", "second"]);
    expect(asked).toEqual(["unfit", "first"]);
    await fail("later");
    ask();
    await expect.poll(() => asked.length, patience).toBe(3);

    hurry();
    await expect.poll(() => asked.length, patience).toBeGreaterThan(4);
    expect(asked.slice(2, 5)).toEqual(["later", "first", "first"]);
    expect(waiting()).toEqual(["unfit", "first", "second", "later"]);
    expect(log).toHaveLength(4);

    present.isBroken = false;
    await expect.poll(() => failureCounts(workspace), patience).toMatchObject({ stored: 4, decided: 3 });
    expect(waiting()).toEqual(["unfit"]);
  });

  it("is looked at again within the minute if it could not be after another activation", async () => {
    const workspace = await workspaceHere();
    await workspace.stores.decide(({ db }) =>
      recordFailure(db, { kind: "connection", id: "c5", name: "mail" }, undefined),
    );
    const given = tellingHere(workspace);
    const prepare = vi.fn(given.prepare);
    const { blockers } = telling({ ...given, prepare });
    const unfit = [{ code: "input_refused", kind: "task", id: workspace.taskOf("notify") }] as const;
    prepare.mockResolvedValueOnce({ blockers: unfit }).mockRejectedValueOnce(new Error("No database"));
    const failure: FailureKey = { kind: "connection", subject: "c5", episode: "1" };
    await expect.poll(() => blockers(failure), patience).toEqual(unfit);

    hurry();
    await workspace.setWorkflow({ name: "hourly" });
    await expect.poll(() => failureCounts(workspace), patience).toMatchObject({ stored: 1, decided: 1 });
    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it("is told by the names that the task and the workflow had", async () => {
    const workspace = await workspaceHere();
    const { setWorkflow, taskOf, versionOf, workflowId } = workspace;
    await setWorkflow({ taskId: taskOf("throwing") });
    const runId = await queued(workspace, startOfWorkflow(workspace));
    await carryingOut(workspace);
    await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status: "ERROR" });
    const throwing = { name: "throwing", versionId: versionOf("throwing") };
    await republished(workspace, throwing, { op: "renameTask", name: "renamed" });
    await setWorkflow({ taskId: taskOf("throwing"), name: "weekly" });

    const { log } = telling(tellingHere(workspace));
    await settled(workspace);
    const notice = {
      event: "run failed",
      task: "throwing",
      runId,
      code: "internal",
      workflow: workflowId,
      name: "daily",
    };
    expect(lettersOf(workspace, runId)).toEqual([notice]);
    expect(log).toMatchObject([{ runId, workflowId, disposition: "admitted" }]);
  });

  it("is left to the next start from where a close found the notices", async () => {
    const workspace = await workspaceHere();
    // Others than in the tests before, whose notices have runs in the same tables of the library.
    for (const id of ["c2", "c3", "c4"]) {
      await workspace.stores.decide(({ db }) => recordFailure(db, { kind: "connection", id, name: id }, undefined));
    }
    const given = tellingHere(workspace);
    const order: string[] = [];
    const closing = async () => {
      await Promise.all([notices.close(), notices.close()]);
      order.push("closed");
    };
    const transact: Telling["transact"] = async work => {
      void closing();
      const result = await given.transact(work);
      order.push("decided");
      return result;
    };
    const notices = telling({ ...given, transact });
    await expect.poll(() => order, patience).toEqual(["decided", "closed"]);
    expect(await failureCounts(workspace)).toMatchObject({ stored: 3, decided: 1 });

    telling(given);
    await expect.poll(() => failureCounts(workspace), patience).toMatchObject({ stored: 3, decided: 3 });
  });

  it("is not looked for any more once a close is asked for", async () => {
    const workspace = await workspaceHere();
    const given = tellingHere(workspace);
    // What has ended, and what is live.
    for (const last of [1, 2]) {
      const read = vi.fn(given.reads.query.bind(given.reads));
      const query: Telling["reads"]["query"] = async (...asked) => {
        // The first is asked for before there is anything to close.
        await Promise.resolve();
        const answer = read(...asked);
        if (read.mock.calls.length === last) {
          void notices.close();
        }
        return answer;
      };
      const notices = telling({ ...given, reads: { query } });
      await expect.poll(() => read.mock.calls.length, patience).toBe(last);
      await notices.close();
      expect(read).toHaveBeenCalledTimes(last);
    }
  });
});
