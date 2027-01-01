/**
 * What someone wants to make live, what it was finished with and what they accepted of it. One row is of one actor and
 * one candidate. Its selection is settled when it is opened, and `acknowledged` only gains. Evidence without a basis is
 * of a check that found nothing wrong while something else is open, and can be replaced. The basis comes once, and
 * finishes the review with the evidence beside it, which is what an activation has to name. The evidence is shared with
 * other reviews, and nothing of a review is ever written to it. Whoever stores the results of cases has to keep those
 * that a basis names.
 *
 * live_activation and target_activation have no foreign key, since no activation is ever deleted.
 *
 * A review ends when its row is deleted, by whoever holds the lock of the workspace. That lets its snapshot go. It also
 * lets go of the stamps of the draft after draft_seq, where a stamp that is gone would count as one that never was. So
 * whoever deletes stamps removes the expired reviews first, and then keeps those above the lowest draft_seq of a review
 * without an activation. One with an activation stays for good, and holds no stamp, since it allows nothing more.
 */
export const reviewTable = `
CREATE TABLE IF NOT EXISTS quasit_review (
  id text PRIMARY KEY,
  operation text NOT NULL CHECK (operation IN ('publication', 'rollback')),
  actor text NOT NULL CHECK (actor <> ''),
  installation_id text NOT NULL,
  restore_epoch bigint NOT NULL CHECK (restore_epoch >= 0),
  live_activation text NOT NULL,
  target_activation text,
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  settings_id text NOT NULL REFERENCES quasit_settings_version,
  context_id text NOT NULL,
  draft_seq bigint CHECK (draft_seq >= 0),
  case_ids text[] NOT NULL,
  expires_at bigint NOT NULL,
  validation_id text,
  validation_scope text NOT NULL GENERATED ALWAYS AS ('full') STORED,
  basis bytea,
  finished_validation_id text GENERATED ALWAYS AS (CASE WHEN basis IS NOT NULL THEN validation_id END) STORED,
  acknowledged text[] NOT NULL DEFAULT '{}',
  CONSTRAINT quasit_review_selection CHECK (CASE operation
    WHEN 'publication' THEN draft_seq IS NOT NULL AND target_activation IS NULL
    ELSE draft_seq IS NULL AND target_activation IS NOT NULL
  END),
  CONSTRAINT quasit_review_finished CHECK (basis IS NULL OR validation_id IS NOT NULL),
  FOREIGN KEY (validation_id, snapshot_id, settings_id, validation_scope)
    REFERENCES quasit_validation (id, snapshot_id, settings_id, scope),
  UNIQUE (id, operation, actor, snapshot_id, settings_id, finished_validation_id)
);
CREATE INDEX IF NOT EXISTS quasit_review_snapshot ON quasit_review (snapshot_id);
CREATE INDEX IF NOT EXISTS quasit_review_settings ON quasit_review (settings_id);
CREATE INDEX IF NOT EXISTS quasit_review_validation ON quasit_review (validation_id);
CREATE INDEX IF NOT EXISTS quasit_review_expiry ON quasit_review (expires_at);
`;
