import { expect, it } from "vitest";

import { storeDecision } from "../../../src/store/notices/decided.js";
import { type PendingFailure, pendingFailures } from "../../../src/store/notices/pending.js";
import { applySavedTables } from "../../../src/store/saved/tables.js";
import { withPostgres } from "../../support/store/database.js";
import { savedTables } from "../saved/fixture.js";

const failed = (subject: string, occurredAt: number, given: Partial<PendingFailure> = {}): PendingFailure => ({
  ...{ kind: "connection", subject, episode: "1", occurredAt, reason: "provider", task: null, automationId: null },
  ...given,
});

withPostgres("the failures that nothing is decided about", url => {
  it("are paged by their time and key, past those that stay pending, and found again from the first", async () => {
    const { session } = await savedTables(url());
    await applySavedTables(session);
    const store = async (failures: readonly PendingFailure[]) => {
      for (const { kind, subject, episode, occurredAt, task } of failures) {
        const sql = `INSERT INTO quasit_failure_event
          (kind, subject, episode, reason, occurred_at, name, failed_task_id, task, source)
          VALUES ($1, $2, $3, 'provider', $4, 'mail', $5, $6, $7)`;
        const facts = task === null ? [null, null, null] : ["t1", "the target of its automation", task];
        await session.query(sql, [kind, subject, episode, occurredAt, ...facts]);
      }
    };
    const pageAfter = (after?: PendingFailure) => pendingFailures(session, { limit: 2, ...(after && { after }) });

    const decided = failed("b", 15);
    const pending = [
      ...[failed("B", 10), failed("a", 10), failed("A", 10, { kind: "source_failure", task: "feed" })],
      ...[failed("a", 20, { episode: "9" }), failed("a", 20, { episode: "10" })],
    ];
    await store([decided, ...pending.toReversed()]);
    await storeDecision(session, decided, { disposition: "suppressed", suppression: "disabled" });

    const first = await pageAfter();
    expect(first).toEqual(pending.slice(0, 2));
    const late = failed("c", 5);
    await store([late]);
    const second = await pageAfter(first.at(-1));
    expect(second).toEqual(pending.slice(2, 4));
    expect(await pageAfter(second.at(-1))).toEqual(pending.slice(4));
    expect(await pageAfter()).toEqual([late, pending[0]]);
  });
});
