import type { Queryable } from "../../queryable.js";

/**
 * Which checks were accepted for code that was live already, once a server had prepared its tasks otherwise. A row is
 * written once and never changed. It is of the publication or the rollback that made the code live, and of a check of
 * all of that snapshot, by the digest of what its tasks were prepared to. The settings are those that the check went by,
 * and can be others than those of the publication.
 *
 * Both references are for good, as a run that was admitted by the check is held to it for as long as it is kept. That
 * of the check keeps its evidence, whether it has expired or not, and so the snapshot with the versions and products
 * that it names. That of the publication keeps the activation, which nothing deletes anyway.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_abi_recheck (
  publication_id text NOT NULL,
  cause text NOT NULL CHECK (cause IN ('publication', 'rollback')),
  snapshot_id text NOT NULL,
  products_digest bytea NOT NULL CHECK (octet_length(products_digest) = 32),
  validation_id text NOT NULL UNIQUE,
  settings_id text NOT NULL,
  validation_scope text NOT NULL GENERATED ALWAYS AS ('full') STORED,
  PRIMARY KEY (publication_id, products_digest),
  FOREIGN KEY (publication_id, snapshot_id, cause) REFERENCES quasit_activation (id, snapshot_id, cause),
  FOREIGN KEY (validation_id, snapshot_id, settings_id, validation_scope)
    REFERENCES quasit_validation (id, snapshot_id, settings_id, scope)
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyRecheckSchema(db: Queryable) {
  await db.query(schema);
}
