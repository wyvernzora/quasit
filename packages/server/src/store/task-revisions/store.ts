import { codes, QuasitError, type TaskRevision } from "@quasit/core";

import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/**
 * A revision names all that its task was loaded from, so a row that is there already is the same one. Two statements
 * that insert the same rows wait for each other, and the order keeps that from being a deadlock.
 */
const keepRevisions = `INSERT INTO quasit_task_revisions (revision, task)
SELECT revision, task FROM unnest($1::text[], $2::text[]) AS given(revision, task) ORDER BY revision
ON CONFLICT (revision) DO NOTHING`;

const readRevisions = "SELECT task FROM quasit_task_revisions WHERE revision = ANY($1::text[])";

export interface TaskRevisionStore {
  /** Store those that are not stored yet, all or none. */
  keep(tasks: readonly TaskRevision[]): Promise<void>;
  /** Those of the revisions that are stored, in any order. Rejects as `internal` when the text of one is not JSON. */
  read(revisions: readonly string[]): Promise<TaskRevision[]>;
}

/** Stores each task as the JSON text of the whole value, under its revision. */
export function postgresTaskRevisionStore(db: Queryable): TaskRevisionStore {
  // ponytail: nothing deletes a row, so the table grows by every distinct revision ever kept; once runs expire,
  // delete the revisions that no kept run names.
  return {
    async keep(tasks) {
      const revisions = tasks.map(({ revision }) => revision);
      const texts = tasks.map(task => JSON.stringify(task));
      await guarded(db.query(keepRevisions, [revisions, texts]));
    },
    async read(revisions) {
      const { rows } = await guarded(db.query(readRevisions, [revisions]));
      return (rows as { task: string }[]).map(({ task }) => parsed(task));
    },
  };
}

/** The parser's own error quotes the text, so it is not kept. */
function parsed(task: string) {
  try {
    return JSON.parse(task) as TaskRevision;
  } catch {
    // Not `unavailable`, as for a query that failed: the text stays what it is.
    throw new QuasitError(codes.internal, "A stored task revision is not JSON");
  }
}
