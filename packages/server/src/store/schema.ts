import { cancellationTable } from "./cancellation/store.js";
import { interruptionReasons } from "./interruptions/store.js";
import { leaseAcquisitionSchema } from "./leases/acquisition.js";
import type { Queryable } from "./queryable.js";
import { secretsTable } from "./secrets/schema.js";
import { spendSchema } from "./spend/schema.js";
import { waitsTable } from "./waits/store.js";

/**
 * Key-value entries are JSON text, not jsonb, which would reject a NUL character in a string, reorder keys and normalise
 * numbers. Every statement is idempotent.
 */
const schema = `
${leaseAcquisitionSchema};
CREATE TABLE IF NOT EXISTS quasit_kv (
  namespace text NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  expires_at double precision,
  PRIMARY KEY (namespace, key)
);
${secretsTable};
CREATE TABLE IF NOT EXISTS quasit_run_interruption (
  run_id text PRIMARY KEY,
  detected_at double precision NOT NULL,
  reason text NOT NULL CHECK (reason IN (${interruptionReasons.map(reason => `'${reason}'`).join(", ")})),
  position integer NOT NULL CHECK (position >= 0),
  path text NOT NULL,
  count integer NOT NULL CHECK (count > 0)
);
${spendSchema}
${cancellationTable}
${waitsTable}`;

/** One simple query, so Postgres applies it in one implicit transaction. Not safe to race without the lock. */
export async function applySchema(db: Queryable) {
  await db.query(schema);
}
