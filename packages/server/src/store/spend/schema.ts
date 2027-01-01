/**
 * A row is one physical request that was let through, whether or not it was then sent. `bound_tokens` is the most that
 * the whole request can use, if that is proven. `used_tokens` is NULL for as long as nobody knows what it used.
 */
export const spendSchema = `
CREATE TABLE IF NOT EXISTS quasit_model_spend (
  execution_kind text NOT NULL CHECK (execution_kind IN ('run', 'poll')),
  execution_id text NOT NULL,
  path text NOT NULL,
  attempt bigint NOT NULL CHECK (attempt >= 0),
  task text NOT NULL,
  revision text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  bound_tokens bigint CHECK (bound_tokens >= 0),
  used_tokens bigint CHECK (used_tokens >= 0),
  reserved_at double precision NOT NULL,
  PRIMARY KEY (execution_kind, execution_id, path, attempt)
);
CREATE INDEX IF NOT EXISTS quasit_model_spend_reserved ON quasit_model_spend (reserved_at);
`;
