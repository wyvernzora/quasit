import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import type { Json } from "@quasit/core";

import { prepareStart } from "../../../dist/saved/start/prepare.js";
import { slotOf } from "../../../dist/saved/start/slot.js";
import type { Admitting, Preparing } from "../../../src/saved/start/start.js";
import { decisions } from "../../support/durable/decisions.js";
import { startingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

const waitUntil = 5;

withPostgres("a prepared run that a timer or a poll decides on", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is offered with what is in its way, and is queued with the decision or ends it", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, requesting, runs, setWorkflow, taskOf, workflowId } = workspace;
    const producer = { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000 };
    await setWorkflow({ producer });
    const prepare = (items: readonly Json[], ofWorkflow = workflowId): Promise<Preparing> =>
      prepareStart(requesting, randomUUID(), {
        ...{ kind: "poll", origin: "trigger", workflowId: ofWorkflow, items, claims: [] },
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
    expect(await offered(ready, { ...requesting, gates: { prepare: () => undefined } })).toEqual(closed);
    expect(await offered(unfit)).toEqual({ kind: "refused", error: "invalid" });
    expect(await offered(unknown)).toEqual({ kind: "refused", error: "unavailable" });

    await expect(decide(ready, "UPDATE quasit_secrets SET name = 'other'")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect((await pool.query("SELECT name FROM quasit_secrets")).rows).toEqual([{ name: "token" }]);
    expect(await runs()).toEqual([]);
    await decide(ready, "UPDATE quasit_secrets SET updated_at = 1");
    expect(await runs()).toMatchObject([{ workflowId, attributes: { origin: "trigger" } }]);

    await setWorkflow({ producer, overlap: true });
    expect([await offered(ready), await offered(unfit)]).toEqual([closed, closed]);
  });
});
