import { expect, it, vi } from "vitest";

import type { Transaction } from "../../../dist/durable/admission/transaction.js";
import type { Deciding } from "../../../src/runs/notices/decide.js";
import { notificationIdOf } from "../../../src/runs/notices/notice.js";
import type { FailureKey } from "../../../src/store/notices/events.js";
import { decisions, runNamed } from "../../support/durable/decisions.js";
import { broken, notifyingWorkspace } from "../../support/saved/notices.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const triage = { id: "t1", name: "mail/triage" };
const source = { id: "s1", name: "mail/new" };
const mail = { name: "Mail", target: triage };

withPostgres("the decision of a notice", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const open = () => notifyingWorkspace(url(), opening);

  it("queues a run for each failure, also of what failed before, which is told what was stored with it", async () => {
    const { fail, failRun, recover, decide, runs, pending } = await open();
    const connection = broken("c1", "mail");
    const unreachable = { event: "connection broken", name: "mail", code: "internal" };
    const automation = { id: "w1", name: "Mail" };
    const failures: [FailureKey, object][] = [
      [await failRun("r1", { task: triage }), { event: "run failed", task: triage.name, runId: "r1", code: "failed" }],
      [
        await failRun("r2", { task: triage, automation }, "interrupted"),
        { event: "run interrupted", task: triage.name, runId: "r2", automation: "w1", name: "Mail" },
      ],
      [
        await fail({ kind: "source_failure", id: "w1", ...mail, source }),
        {
          event: "source failing",
          task: triage.name,
          automation: "w1",
          name: "Mail",
          source: source.name,
          code: "internal",
        },
      ],
      [
        await fail({ kind: "target_refusal", id: "w1", ...mail }),
        { event: "run refused", task: triage.name, automation: "w1", name: "Mail", code: "internal" },
      ],
      [
        await fail({ kind: "workflow", id: "w1", name: "Mail" }),
        { event: "automation broken", automation: "w1", name: "Mail", code: "internal" },
      ],
      [await fail(connection), unreachable],
    ];
    await recover(connection);
    failures.push([await fail(connection), unreachable]);
    for (const [key] of failures) {
      expect(await decide(key)).toMatchObject({ decision: { disposition: "admitted", runId: notificationIdOf(key) } });
    }
    expect(await runs()).toEqual(failures.map(([key, notice]) => ({ id: notificationIdOf(key), notice })));
    expect(await pending()).toEqual([]);
    expect(await decide({ kind: "run", subject: "r3", episode: "1" })).toEqual({ state: "unknown" });
  });

  it("is made once by two that prepare the same notice", async () => {
    const { fail, decide, deciding, runs } = await open();
    const key = await fail(broken("c1"));
    const both = Promise.withResolvers<undefined>();
    let count = 0;
    const prepare: Deciding["prepare"] = async notification => {
      count += 1;
      if (count === 2) {
        both.resolve(undefined);
      }
      await both.promise;
      return deciding().prepare(notification);
    };
    const [first, second] = await Promise.all([decide(key, { prepare }), decide(key, { prepare })]);
    expect(first).toMatchObject({ state: "decided", decision: { disposition: "admitted" } });
    expect(second).toEqual(first);
    expect(await runs()).toHaveLength(1);
  });

  it.each([
    ["before", false],
    ["after", true],
  ])("is made once by a server that dies %s its commit and the two that follow", async (_, arrives) => {
    const { fail, decide, deciding, loseCommit, pending, runs, takeOver } = await open();
    const key = await fail(broken("c1"));
    await loseCommit(arrives, () => decide(key));
    const second = await takeOver();
    expect(await pending()).toHaveLength(arrives ? 0 : 1);
    expect(await runs()).toHaveLength(arrives ? 1 : 0);

    const answer = await decide(key, deciding(second.database));
    expect(answer).toMatchObject({ state: "decided", decision: { disposition: "admitted" } });
    await second.stores.close();
    const third = await takeOver();
    expect(await decide(key, deciding(third.database))).toEqual(answer);
    expect(await runs()).toHaveLength(1);
  });

  it("waits for a failure task that is gone, and is made once there is one", async () => {
    const { fail, decide, tell, tasks, removeNotify, pending, runs } = await open();
    const key = await fail(broken("c1"));
    await removeNotify();
    const blocker = { code: "unknown_task", kind: "task", id: tasks.notify };
    expect(await decide(key)).toEqual({ state: "pending", blockers: [blocker] });
    expect(await pending()).toHaveLength(1);
    await tell(tasks.other);
    expect(await decide(key)).toMatchObject({ state: "decided" });
    expect(await runs()).toHaveLength(1);
  });

  it("waits when its run is blocked, and leaves none that was queued by then", async () => {
    const { fail, decide, pending, runs } = await open();
    const key = await fail(broken("c1"));
    const blockers = [{ code: "no_grant", kind: "connection", id: "c2" }] as const;
    const blocked = { state: "pending", blockers };
    expect(await decide(key, { prepare: () => Promise.resolve({ blockers }) })).toEqual(blocked);
    const admit = async ({ enqueue }: Transaction) => {
      await enqueue(runNamed(notificationIdOf(key)), '"queued"');
      return blockers;
    };
    expect(await decide(key, { prepare: () => Promise.resolve({ admit }) })).toEqual(blocked);
    expect(await runs()).toEqual([]);
    expect(await pending()).toHaveLength(1);
    expect(await decide(key)).toMatchObject({ state: "decided", decision: { disposition: "admitted" } });
  });

  it("is prepared again when other settings become live meanwhile, and left alone when they never stop", async () => {
    const { fail, decide, deciding, tell, tasks, pending } = await open();
    const asked: string[] = [];
    const overtaken =
      (times: number): Deciding["prepare"] =>
      async notification => {
        asked.push(notification.taskId);
        if (asked.length <= times) {
          await tell(notification.taskId === tasks.notify ? tasks.other : tasks.notify);
        }
        return deciding().prepare(notification);
      };
    const key = await fail(broken("c1"));
    expect(await decide(key, { prepare: overtaken(1) })).toMatchObject({ state: "decided" });
    expect(asked).toEqual([tasks.notify, tasks.other]);

    asked.length = 0;
    const restless = await fail(broken("c2"));
    expect(await decide(restless, { prepare: overtaken(9) })).toEqual({ state: "pending", blockers: [] });
    expect(asked).toHaveLength(3);
    expect(await pending()).toEqual([expect.objectContaining(restless)]);
  });

  it("does not wait for an earlier failure whose notice the failure task refuses", async () => {
    const { fail, failRun, decide, tell, tasks, pending, pool } = await open();
    await tell(tasks.choosy);
    const refused = await failRun("r1", { task: triage });
    await pool.query("UPDATE quasit_failure_event SET occurred_at = 0");
    await fail(broken("c1"));
    const answers = [];
    for (const key of await pending()) {
      answers.push(await decide(key));
    }
    const blocker = { code: "notice_mismatch", kind: "task", id: tasks.choosy };
    expect(answers).toEqual([{ state: "pending", blockers: [blocker] }, expect.objectContaining({ state: "decided" })]);
    expect(await pending()).toEqual([expect.objectContaining(refused)]);
  });

  it("says why nobody is told, which stays so whatever is live later", async () => {
    const { fail, failRun, decide, tell, tasks } = await open();
    const notify = { id: tasks.notify, name: "notify" };
    const told = await decide(await fail(broken("c1")));
    const runId = (told as { decision: { runId: string } }).decision.runId;
    const suppressed = (suppression: string) => ({ decision: { disposition: "suppressed", suppression } });
    const admitted = { decision: { disposition: "admitted" } };

    expect(await decide(await failRun("r1", { task: notify }))).toMatchObject(suppressed("failure_task"));
    const refused = await fail({ kind: "target_refusal", id: "w1", name: "Mail", target: notify });
    expect(await decide(refused)).toMatchObject(suppressed("failure_task"));
    const polled = await fail({ kind: "source_failure", id: "w1", name: "Mail", target: triage, source: notify });
    expect(await decide(polled)).toMatchObject(suppressed("failure_task"));
    const target = await fail({ kind: "source_failure", id: "w2", name: "Mail", target: notify, source });
    expect(await decide(target)).toMatchObject(admitted);

    await tell(tasks.other);
    expect(await decide(await failRun(runId, { task: notify }))).toMatchObject(suppressed("notification"));
    await tell(null);
    const unheard = await fail(broken("c2"));
    expect(await decide(unheard)).toMatchObject(suppressed("disabled"));
    await tell(tasks.notify);
    expect(await decide(unheard)).toMatchObject(suppressed("disabled"));
  });
});
