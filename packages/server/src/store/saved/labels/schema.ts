import type { Queryable } from "../../queryable.js";

/**
 * What sets and tasks are called, and which set a task is in. Nothing else that is stored has it, so that a label can
 * change at any time. Rows are only added and the newest one of a thing counts, which also tells who called it what,
 * and when. They stay when the thing is gone: runs and old versions may still name it, and its ID is never used again.
 *
 * A set whose newest row has no name was deleted. What is said to be in it is in the default set, as a task without a
 * set is. `code_seq` is what the workspace had then, by which the labels of before something became live are told.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_label (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('set', 'task')),
  id text NOT NULL,
  name text,
  set_id text,
  actor text NOT NULL,
  given_at double precision NOT NULL DEFAULT extract(epoch FROM now()) * 1000,
  code_seq bigint NOT NULL,
  CONSTRAINT quasit_label_is_whole CHECK (CASE kind WHEN 'task' THEN name IS NOT NULL ELSE set_id IS NULL END)
);
CREATE INDEX IF NOT EXISTS quasit_label_newest ON quasit_label (kind, id, seq DESC);
`;

/** One simple query, as the schemas of the other saved tables. */
export async function applyLabelSchema(db: Queryable) {
  await db.query(schema);
}
