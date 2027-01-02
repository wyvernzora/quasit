import type { Queryable } from "../../queryable.js";
import { secretsTable } from "../../secrets/schema.js";

/**
 * How often what is live for an automation, an access or a secret has changed, so that whatever was decided under an
 * earlier answer can be told from what holds now, also where the answers are equal. Each counter only ever goes up, by
 * the transaction that appends the activation, and its first value is 1. A row is never deleted: one that is retired,
 * revoked or deleted keeps the next thing with its identity from starting at a count that something old still has.
 *
 * - An automation has two. The action is what it does when it fires, and the timer is when it fires by itself. The
 *   timer took effect at effective_at, in epoch milliseconds of the database's clock, and no earlier instant is its to
 *   fire. No schedule of the automation fires for an instant up to discarded_through either, which only ever goes up
 *   and which no activation changes.
 * - The subject of an authority is the ID of a connection, or for a grant the JSON text of the connection's ID and one
 *   of its tools, or null for all of them. The count is that of what access it gives, to which account and where. A new
 *   value of a secret for the same account leaves it as it was. Once all tools are granted, the row of a single tool
 *   says that it is revoked, though it may be called. So whoever admits a run reads the row for all of them beside it.
 * - A secret has one for its value, which quasit_secrets has beside it while there is one. A deletion counts too.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_workflow_guard (
  workflow_id text PRIMARY KEY,
  action_generation bigint NOT NULL CHECK (action_generation > 0),
  timer_generation bigint NOT NULL CHECK (timer_generation > 0),
  effective_at double precision NOT NULL,
  retired boolean NOT NULL,
  discarded_through bigint
);
CREATE TABLE IF NOT EXISTS quasit_authority (
  kind text NOT NULL CHECK (kind IN ('connection', 'grant')),
  subject_id text NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  revoked boolean NOT NULL,
  PRIMARY KEY (kind, subject_id)
);
CREATE TABLE IF NOT EXISTS quasit_secret_generation (
  name text PRIMARY KEY,
  generation bigint NOT NULL CHECK (generation > 0),
  deleted boolean NOT NULL
);
${secretsTable};
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applyOperationsSchema(db: Queryable) {
  await db.query(schema);
}
