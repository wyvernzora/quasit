/**
 * What the database's clock says, in epoch milliseconds. Only for a statement after the one that locks: a statement that
 * waits for a lock may have read the clock before. Not `now()`, which is when the transaction began.
 */
export const clock = `clock AS MATERIALIZED (
  SELECT (extract(epoch FROM clock_timestamp()) * 1000)::double precision AS now
)`;

/** The same as a whole number, for a column that keeps one. */
export const nowMs = "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint";
