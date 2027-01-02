import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** Not among the tables that the server makes, since nothing of it keeps a task here. */
export const taskRevisionTable = `CREATE TABLE IF NOT EXISTS quasit_task_revisions (
  revision text PRIMARY KEY,
  task text NOT NULL
)`;

/**
 * A row that is there already stays, whatever its text. Two statements that insert the same rows wait for each other,
 * and the order keeps that from being a deadlock.
 */
const keepRevisions = `INSERT INTO quasit_task_revisions (revision, task)
SELECT revision, task FROM unnest($1::text[], $2::text[]) AS given(revision, task) ORDER BY revision
ON CONFLICT (revision) DO NOTHING`;

const readRevisions = "SELECT revision, task AS text FROM quasit_task_revisions WHERE revision = ANY($1::text[])";

/** The JSON text of a task, and the revision that it is stored under. */
export interface TaskText {
  readonly revision: string;
  readonly text: string;
}

export interface TaskRevisionStore {
  /** Store those whose revision is not stored yet, all or none. */
  keep(tasks: readonly TaskText[]): Promise<void>;
  /** Those of the revisions that are stored, in any order, with their texts as they are. */
  read(revisions: readonly string[]): Promise<TaskText[]>;
}

export function postgresTaskRevisionStore(db: Queryable): TaskRevisionStore {
  // ponytail: nothing deletes a row, so the table grows by every distinct revision ever kept; once runs expire,
  // delete the revisions that no kept run names.
  return {
    async keep(tasks) {
      const revisions = tasks.map(({ revision }) => revision);
      const texts = tasks.map(({ text }) => text);
      await guarded(db.query(keepRevisions, [revisions, texts]));
    },
    async read(revisions) {
      return (await guarded(db.query(readRevisions, [revisions]))).rows as TaskText[];
    },
  };
}
