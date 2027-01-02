import { randomUUID } from "node:crypto";

import { Cron } from "croner";
import { expect, it } from "vitest";

import type { Json } from "@quasit/core";

import { prepareStart } from "../../../dist/saved/start/prepare.js";
import { slotOf } from "../../../dist/saved/start/slot.js";
import { decideSlot } from "../../../src/store/schedules/decide.js";
import { scheduledRunId } from "../../../src/store/schedules/slot.js";
import type { Admitting, Preparing } from "../../../src/saved/start/start.js";
import { decisions } from "../../support/durable/decisions.js";
import { startingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

const waitUntil = 5;

withPostgres("a prepared run that a timer or a poll decides on", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is offered with what is in its way, and is queued with the decision or ends it", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, requesting, runs, setAutomation, taskOf, automationId } = workspace;
    const producer = { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000 };
    await setAutomation({ producer });
    const prepare = (items: readonly Json[], ofAutomation = automationId): Promise<Preparing> =>
      prepareStart(requesting, randomUUID(), {
        ...{ kind: "poll", origin: "trigger", automationId: ofAutomation, items, claims: [] },
      });
    const offered = (prepared: Preparing, admitting: Admitting = requesting) =>
      requesting.transact(async transaction => {
        const { rows } = await transaction.db.query("SELECT live_activation AS id FROM quasit_workspace");
        const [{ id }] = rows as [{ id: string }];
        return slotOf(transaction, admitting, prepared, waitUntil).available(transaction.db, id);
      });
    const decide = (prepared: Preparing, decision: string) =>
      requesting.transact(async transaction => {
        await transaction.db.query(decision);
        await slotOf(transaction, requesting, prepared, waitUntil).enqueue(transaction.db);
      });
    const closed = { kind: "closed", waitUntil };

    const ready = await prepare([{ unread: 1 }]);
    const unfit = await prepare([1]);
    const unknown = await prepare([], "another");
    expect(await offered(ready)).toEqual({ kind: "open" });
    const shut = { ...requesting.gates, prepare: () => undefined };
    expect(await offered(ready, { ...requesting, gates: shut })).toEqual(closed);
    expect(await offered(unfit)).toEqual({ kind: "refused", error: "invalid" });
    expect(await offered(unknown)).toEqual({ kind: "refused", error: "unavailable" });

    await expect(decide(ready, "UPDATE quasit_secrets SET name = 'other'")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect((await pool.query("SELECT name FROM quasit_secrets")).rows).toEqual([{ name: "token" }]);
    expect(await runs()).toEqual([]);
    await decide(ready, "UPDATE quasit_secrets SET updated_at = 1");
    expect(await runs()).toMatchObject([{ automationId, attributes: { origin: "trigger" } }]);

    await setAutomation({ producer, overlap: true });
    expect([await offered(ready), await offered(unfit)]).toEqual([closed, closed]);
  }, 20_000);

  it("is started for a slot of a schedule with all that is stored of it, or with none of it", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, requesting, runs, taskOf, automationId } = workspace;
    await pool.query("UPDATE quasit_workflow_guard SET effective_at = 0");
    const at = Math.floor(Date.now() / 1000) * 1000;
    const slot = { automationId, timerGeneration: 1n, at };
    const runId = scheduledRunId(slot);
    const live = {
      ...{ schedule: new Cron("* * * * * *"), overlap: false },
      facts: { name: "daily", targetId: taskOf("greet") },
    };
    const decideWith = async (id: string) => {
      const prepared = await prepareStart(requesting, id, { kind: "schedule", automationId, at });
      return requesting.transact(transaction =>
        decideSlot(transaction.db, slot, {
          present: () => Promise.resolve(live),
          ...slotOf(transaction, requesting, prepared, waitUntil),
        }),
      );
    };
    const stored = async () => {
      const { rows } = await pool.query(`SELECT 'start' AS what, run_id AS id FROM quasit_schedule_start
        UNION ALL SELECT 'occupancy', execution_id FROM quasit_workflow_occupancy
        UNION ALL SELECT 'decision', disposition FROM quasit_schedule_decision`);
      return rows as unknown[];
    };

    // A run under another ID than that of the slot, and then one whose ID the library has already.
    await expect(decideWith(randomUUID())).rejects.toMatchObject({ code: "unavailable" });
    expect([await runs(), await stored()]).toEqual([[], []]);
    await pool.query("INSERT INTO dbos.workflow_status (workflow_uuid) VALUES ($1)", [runId]);
    await expect(decideWith(runId)).rejects.toThrow();
    expect([await runs(), await stored()]).toEqual([[], []]);
    await pool.query("DELETE FROM dbos.workflow_status WHERE workflow_uuid = $1", [runId]);

    const decided = { state: "decided", decision: { ...slot, disposition: "admitted", runId } };
    expect(await decideWith(runId)).toEqual(decided);
    expect(await runs()).toMatchObject([
      { id: runId, automationId, queue: "runs", status: "ENQUEUED", phase: "queued" },
    ]);
    expect(await stored()).toEqual([
      ...[{ what: "start", id: runId }],
      ...[{ what: "occupancy", id: runId }],
      ...[{ what: "decision", id: "admitted" }],
    ]);
    expect(await decideWith(runId)).toEqual(decided);
    expect(await runs()).toHaveLength(1);
  });
});
