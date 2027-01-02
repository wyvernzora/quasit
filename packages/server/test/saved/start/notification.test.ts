import { expect, it } from "vitest";

import { notificationOf } from "../../../dist/saved/start/notification.js";
import { storeFailure } from "../../../src/store/notices/events.js";
import { decideNotice, type Deciding } from "../../../src/runs/notices/decide.js";
import { notificationIdOf } from "../../../src/runs/notices/notice.js";
import { pendingFailures } from "../../../src/store/notices/pending.js";
import { decisions } from "../../support/durable/decisions.js";
import { startingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the run that tells of a failure", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is queued with the decision of its notice, which waits while anything is in its way", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { installing, mailId, pool, requesting, runs, stores, taskOf } = workspace;
    await stores.decide(({ db }) => storeFailure(db, { kind: "connection", id: "c1", name: "mail" }, "internal"));
    const pending = () => pendingFailures(pool, { limit: 9 });
    const [failure] = await pending();
    if (!failure) {
      throw new Error("No failure is stored");
    }
    const decide = (prepare: Deciding["prepare"]) =>
      decideNotice({ ...requesting, builtins: () => Promise.resolve([]), prepare }, failure);
    const prepare = notificationOf(requesting);

    const closed = notificationOf({ ...requesting, gates: { ...requesting.gates, prepare: () => undefined } });
    const blocker = { code: "closed", kind: "task", id: taskOf("told") };
    expect(await decide(closed)).toEqual({ state: "pending", blockers: [blocker] });

    const asked: string[] = [];
    const overtaken: Deciding["prepare"] = async notification => {
      asked.push(notification.taskId);
      if (asked.length === 1) {
        const server = { op: "setServer", limits: {}, captureConversation: false, maxSessions: null };
        await installing({ ...server, failureTaskId: taskOf("greet") });
      }
      return prepare(notification);
    };
    const revoke = (isRevoked: boolean) => pool.query("UPDATE quasit_authority SET revoked = $1", [isRevoked]);
    await revoke(true);
    // By the task that is told now, and not by the one that it was prepared for first.
    const refused = { code: "no_authority", kind: "connection", id: mailId };
    expect(await decide(overtaken)).toMatchObject({ state: "pending", blockers: [refused] });
    expect(asked).toEqual([taskOf("told"), taskOf("greet")]);
    expect([await runs(), await pending()]).toEqual([[], [failure]]);

    await revoke(false);
    const decided = await decide(prepare);
    const runId = notificationIdOf(failure);
    expect(decided).toMatchObject({ state: "decided", decision: { disposition: "admitted", runId } });
    expect(await decide(prepare)).toEqual(decided);
    expect(await runs()).toMatchObject([
      { id: runId, queue: "runs", automationId: null, phase: null, attributes: { task: "greet", origin: "failure" } },
    ]);
  }, 20_000);
});
