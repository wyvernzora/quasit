import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished } from "vitest";

import { inTransaction } from "../../../dist/durable/cancellation/transaction.js";
import { type DeletingHost, deleteWorkflows } from "../../../dist/durable/maintenance/delete.js";
import { lookForRows } from "../../../dist/durable/maintenance/look.js";
import { unhurried } from "../../support/durable/cancelling.ts";
import { endedRun } from "../../support/durable/deleting.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import { columnsHolding } from "../../support/durable/traces.ts";
import { asAdmin, databaseUrl, openPool } from "../../support/store/database.js";

type Library = DeletingHost["library"];

/** Answers success and does nothing. */
const idle: Library = { deleteWorkflows: () => Promise.resolve() };

const proven = (...gone: string[]) => ({ gone, undecided: [] });

/** Deletes workflows of the database, by the launched library unless another is given. */
function deleterOf(database: string) {
  const sessions = openPool(databaseUrl(database));
  onTestFinished(() => sessions.end());
  return (ids: string[], library: Library = DBOS, signal = unhurried()) =>
    deleteWorkflows({ sessions, library }, ids, signal);
}

const insertStatus = (id: string) => `INSERT INTO dbos.workflow_status (workflow_uuid) VALUES ('${id}')`;

durableTest("a run leaves no row behind, and those of its child and of another run stay", async ({ durable }) => {
  const { database } = durable;
  const places = (id: string) => columnsHolding(id, database);
  const run = await endedRun();
  const neighbour = await endedRun();
  const before = await places(neighbour.id);
  expect(before).toEqual([
    "notifications.destination_uuid",
    "operation_outputs.workflow_uuid",
    "streams.workflow_uuid",
    "workflow_events.workflow_uuid",
    "workflow_events_history.workflow_uuid",
    "workflow_input.workflow_uuid",
    "workflow_output.workflow_uuid",
    "workflow_status.parent_workflow_id",
    "workflow_status.workflow_uuid",
  ]);
  expect(await places(run.id)).toEqual(before);

  expect(await deleterOf(database)([run.id])).toEqual(proven(run.id));
  expect(await places(run.id)).toEqual(["workflow_status.parent_workflow_id"]);
  expect(await places(run.childId)).toEqual([
    "operation_outputs.workflow_uuid",
    "workflow_input.workflow_uuid",
    "workflow_output.workflow_uuid",
    "workflow_status.workflow_uuid",
  ]);
  expect(await places(neighbour.id)).toEqual(before);
});

durableTest("the kept answers of a cancelled run's local changes go with it", async ({ durable }) => {
  const { database } = durable;
  const { id } = await endedRun("cancel");
  expect(await columnsHolding(id, database)).toContain("transaction_completion.workflow_id");
  const ids: string[] = [id];
  const reusing: Library = {
    deleteWorkflows: (...given) => {
      ids[0] = "of another call";
      return DBOS.deleteWorkflows(...given);
    },
  };
  expect(await deleterOf(database)(ids, reusing)).toEqual(proven(id));
});

/** A row of each table that holds any of a workflow, which its first column names. */
const rowsLeft = [
  { table: "external_objects", columns: "workflow_uuid, object_key, store_id, created_at", values: ", 'k', 's', 0" },
  { table: "notifications", columns: "destination_uuid, message", values: ", 'm'" },
  { table: "operation_outputs", columns: "workflow_uuid, function_id", values: ", 0" },
  { table: "streams", columns: 'workflow_uuid, key, value, "offset"', values: ", 'k', 'v', 0" },
  { table: "transaction_completion", columns: "workflow_id, function_num, output", values: ", 0, 'o'" },
  { table: "workflow_events", columns: "workflow_uuid, key, value", values: ", 'k', 'v'" },
  { table: "workflow_events_history", columns: "workflow_uuid, function_id, key, value", values: ", 0, 'k', 'v'" },
  { table: "workflow_input", columns: "workflow_uuid", values: "" },
  { table: "workflow_output", columns: "workflow_uuid", values: "" },
  { table: "workflow_status", columns: "workflow_uuid", values: "" },
];

durableTest("a row that was left in any one table is found each time until it is gone", async ({ durable }) => {
  const { database } = durable;
  const sessions = openPool(databaseUrl(database));
  onTestFinished(() => sessions.end());
  const tables = rowsLeft.map(({ table }) => table);
  /** Each ID names its table, so that a failure does too. */
  const ids = [...tables, "never there"].map(name => `${name} ${randomUUID()}`);
  const look = async () => {
    const { gone, undecided } = await inTransaction(sessions, {
      signal: unhurried(),
      work: session => lookForRows(session, ids),
    });
    return { gone: gone.map(id => id.slice(0, -37)), undecided };
  };
  const inserts = rowsLeft.map(
    ({ table, columns, values }, index) =>
      `INSERT INTO dbos.${table} (${columns}) VALUES ('${ids[index] ?? ""}'${values})`,
  );
  // Without its foreign keys, so that each row can be there on its own.
  await asAdmin(["SET session_replication_role = replica", ...inserts].join("; "), database);
  expect(await look()).toEqual(proven("never there"));
  // The library's success is not believed. Only the data source deletes what it keeps.
  expect((await deleterOf(database)(ids, idle)).gone).toHaveLength(2);
  expect(await look()).toEqual(proven("transaction_completion", "never there"));
  for (const { table, columns } of rowsLeft) {
    await asAdmin(`DELETE FROM dbos.${table} WHERE ${columns.split(",")[0] ?? ""} = ANY($1)`, database, [ids]);
  }
  expect(await look()).toEqual(proven(...tables, "never there"));
});

durableTest("nothing is proven gone while a table or a column is unknown or missing", async ({ durable }) => {
  const { database } = durable;
  const id = randomUUID();
  const undecided = (...places: string[]) => ({ gone: [], undecided: places });
  await asAdmin(insertStatus(id), database);
  await asAdmin(
    `CREATE TABLE dbos.later_rows AS SELECT workflow_uuid AS run FROM dbos.workflow_status;
     ALTER TABLE dbos.external_objects ADD COLUMN later text`,
    database,
  );
  try {
    // Before anything is missing, since a later release may only add.
    expect(await deleterOf(database)([id])).toEqual(undecided("external_objects.later", "later_rows.run"));
  } finally {
    await asAdmin("DROP TABLE dbos.later_rows; ALTER TABLE dbos.external_objects DROP COLUMN later", database);
  }
  await asAdmin("ALTER TABLE dbos.external_objects RENAME COLUMN workflow_uuid TO run", database);
  try {
    expect(await deleterOf(database)([id])).toEqual(
      undecided("external_objects.run", "external_objects.workflow_uuid"),
    );
  } finally {
    await asAdmin("ALTER TABLE dbos.external_objects RENAME COLUMN run TO workflow_uuid", database);
  }
  expect(await deleterOf(database)([id])).toEqual(proven(id));
});

durableTest("an abort ends the wait for a library that never answers", async ({ durable }) => {
  const silent: Library = { deleteWorkflows: () => new Promise(() => undefined) };
  const givenUp = new AbortController();
  const waiting = deleterOf(durable.database)([randomUUID()], silent, givenUp.signal);
  givenUp.abort(new Error("given up"));
  await expect(waiting).rejects.toThrow("given up");
});

durableTest("a deletion whose answer was lost is proven by the repeat", async ({ durable }) => {
  const { database } = durable;
  const remove = deleterOf(database);
  const id = randomUUID();
  await asAdmin(insertStatus(id), database);
  const unanswered: Library = {
    deleteWorkflows: async (...given) => {
      await DBOS.deleteWorkflows(...given);
      throw new Error("The answer was lost");
    },
  };
  await expect(remove([id], unanswered)).rejects.toThrow("Database request failed");
  expect(await storedRun(database, id)).toBeUndefined();
  expect(await remove([id])).toEqual(proven(id));
});
