/**
 * When each execution occupied its automation, as half-open intervals of the database's epoch milliseconds. A run
 * that returns to the queue starts a new generation, and an execution is in each phase at most once in a generation, so
 * the two identify its segment, and a transition made again finds it there. A queued one names the poll that handed off
 * to it, if one did.
 */
export const occupancySchema = `
CREATE TABLE IF NOT EXISTS quasit_workflow_occupancy (
  workflow_id text NOT NULL,
  execution_kind text NOT NULL CHECK (execution_kind IN ('run', 'poll')),
  execution_id text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('poll', 'queued', 'running', 'draining')),
  generation integer NOT NULL CHECK (generation >= 0),
  handed_off_by text,
  start_at double precision NOT NULL,
  end_at double precision CHECK (end_at >= start_at),
  PRIMARY KEY (execution_kind, execution_id, phase, generation),
  CHECK ((execution_kind = 'poll') = (phase = 'poll'))
);
CREATE UNIQUE INDEX IF NOT EXISTS quasit_workflow_occupancy_open
  ON quasit_workflow_occupancy (execution_kind, execution_id) WHERE end_at IS NULL;
CREATE INDEX IF NOT EXISTS quasit_workflow_occupancy_ends ON quasit_workflow_occupancy (workflow_id, end_at);
`;
