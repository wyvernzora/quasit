import { DBOS } from "@dbos-inc/dbos-sdk";

import type { RunBody } from "../../../dist/durable/workflow.js";
import { asAdmin } from "../store/admin.ts";

/** What runs executed, in order, and the runs whose second step does not end yet. */
export const recordTables = `
  CREATE TABLE executed (position serial, run text, what text);
  CREATE TABLE held (run text PRIMARY KEY)`;

/** The runs whose body began in this process, noted before anything is awaited. */
export const begun: string[] = [];

/** The input of a run that ends its process, after its first step, each time it is executed. */
export const fatal = "fatal";

/** A body of two steps that records each execution in the database, where it outlives the process. */
export function recordedBody(database: string): RunBody {
  return async (id, input) => {
    begun.push(id);
    const first = async () => {
      await record(database, id, "first");
      return 1;
    };
    const second = async () => {
      await record(database, id, "second");
      await released(id, database);
      return 2;
    };
    const one = await DBOS.runStep(first, { name: "first" });
    if (input === fatal) {
      process.kill(process.pid, "SIGKILL");
    }
    const two = await DBOS.runStep(second, { name: "second" });
    return `${input} ${String(one)} ${String(two)}`;
  };
}

/** Note, over a session of its own, that the run executed something. */
export const record = (database: string, id: string, what: string) =>
  asAdmin("INSERT INTO executed (run, what) VALUES ($1, $2)", database, [id, what]);

export async function released(id: string, database: string) {
  while (await isHeld(database, id)) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

export const isHeld = async (database: string, id: string) =>
  (await asAdmin("SELECT FROM held WHERE run = $1", database, [id])).rowCount !== 0;

export const hold = (database: string, id: string) => asAdmin("INSERT INTO held VALUES ($1)", database, [id]);

export const release = (database: string, id: string) => asAdmin("DELETE FROM held WHERE run = $1", database, [id]);

/** The steps the run executed, in order, repeats included. */
export async function executed(database: string, id: string) {
  const { rows } = await asAdmin("SELECT what FROM executed WHERE run = $1 ORDER BY position", database, [id]);
  return (rows as { what: string }[]).map(({ what }) => what);
}

/** What all runs executed, in order, as `<run> <what>`. */
export async function allExecuted(database: string) {
  const { rows } = await asAdmin("SELECT run || ' ' || what AS what FROM executed ORDER BY position", database);
  return (rows as { what: string }[]).map(({ what }) => what);
}

/** What the library's own table says of the run. */
export async function storedRun(database: string, id: string) {
  const { rows } = await asAdmin("SELECT * FROM dbos.workflow_status WHERE workflow_uuid = $1", database, [id]);
  return rows[0] as Record<string, unknown> | undefined;
}

/** The number and the name of each step the library has stored of the run. */
export async function storedSteps(database: string, id: string) {
  const query = "SELECT function_id, function_name FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY 1";
  const { rows } = await asAdmin(query, database, [id]);
  return (rows as { function_id: number; function_name: string }[]).map(row => [row.function_id, row.function_name]);
}

/** The marks of a run as interrupted, but for when each was made. */
export async function interruptions(database: string, id: string) {
  const query = "SELECT reason, position, path, count FROM quasit_run_interruption WHERE run_id = $1";
  return (await asAdmin(query, database, [id])).rows as object[];
}

/** How many launches the database has marked as neither closed nor healthy. */
export async function marks(database: string) {
  return (await asAdmin("SELECT FROM quasit_durable_launches", database)).rowCount;
}
