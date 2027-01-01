/** The sealed values of secrets by their names, as `postgresSecretStore` reads them. Idempotent, without an end. */
export const secretsTable = `CREATE TABLE IF NOT EXISTS quasit_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  updated_at double precision NOT NULL
)`;
