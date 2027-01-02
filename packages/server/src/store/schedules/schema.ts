import type { Queryable } from "../queryable.js";

/**
 * What came of the times that an automation's schedule names, its slots, in whole epoch milliseconds.
 *
 * A decision is the latest of one timer of the automation, and a later slot of the timer replaces it. The highest slot
 * that any timer decided, and the floor in quasit_workflow_guard, keep a slot from being decided again, so a decision
 * is only deleted once the floor covers it. It names no run, which can expire before it.
 *
 * A start is made with each run that a schedule admits, and says for which slot. It is without a claim until the run
 * is first taken up, and never changes after that. It goes with what its run was admitted by, and is to go only so. No
 * two starts of an automation have the same slot, whatever timer made them.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_schedule_decision (
  workflow_id text NOT NULL REFERENCES quasit_workflow_guard,
  timer_generation bigint NOT NULL CHECK (timer_generation > 0),
  last_slot bigint NOT NULL,
  action_generation bigint NOT NULL CHECK (action_generation > 0),
  decided_at double precision NOT NULL,
  disposition text NOT NULL CHECK (disposition IN ('admitted', 'busy', 'refused')),
  reason text,
  PRIMARY KEY (workflow_id, timer_generation),
  CONSTRAINT quasit_schedule_decision_has_reason CHECK ((disposition = 'refused') = (reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS quasit_schedule_decision_slot
  ON quasit_schedule_decision (workflow_id, last_slot DESC);
CREATE TABLE IF NOT EXISTS quasit_schedule_start (
  run_id text PRIMARY KEY REFERENCES quasit_run_admission ON DELETE CASCADE,
  workflow_id text NOT NULL REFERENCES quasit_workflow_guard,
  timer_generation bigint NOT NULL CHECK (timer_generation > 0),
  slot bigint NOT NULL,
  first_claim_at bigint,
  disposition text CHECK (disposition IN ('run', 'skip')),
  reason text CHECK (reason IN ('early', 'late')),
  CONSTRAINT quasit_schedule_start_has_claim CHECK ((disposition IS NULL) = (first_claim_at IS NULL)),
  CONSTRAINT quasit_schedule_start_has_reason
    CHECK ((coalesce(disposition, '') = 'skip') = (reason IS NOT NULL)),
  CONSTRAINT quasit_schedule_start_slot UNIQUE (workflow_id, slot)
);
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applyScheduleSchema(db: Queryable) {
  await db.query(schema);
}
