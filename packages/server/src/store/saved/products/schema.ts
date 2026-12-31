import type { Queryable } from "../../queryable.js";

/**
 * What came of preparing each task version. An outcome is written once for the version and the ABI it was prepared for,
 * and never changed: a product with its digest, or the diagnostic that its author gets. It goes with the version, so it
 * keeps none that nothing else needs.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_task_outcome (
  version_id text NOT NULL REFERENCES quasit_task_version ON DELETE CASCADE,
  abi text NOT NULL,
  authored_digest text NOT NULL,
  product bytea CHECK (octet_length(product) <= 16777216),
  product_digest text,
  diagnostic bytea CHECK (octet_length(diagnostic) <= 65536),
  PRIMARY KEY (version_id, abi),
  CHECK ((product IS NULL) = (product_digest IS NULL)),
  CHECK ((product IS NULL) <> (diagnostic IS NULL))
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyProductsSchema(db: Queryable) {
  await db.query(schema);
}
