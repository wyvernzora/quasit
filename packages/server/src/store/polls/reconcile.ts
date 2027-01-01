import { decidePoll } from "../../triggers/progress/outcome.js";
import { guarded } from "../failure.js";
import type { DecisionScope } from "../lock/decision.js";
import type { Queryable } from "../queryable.js";
import { countOwner } from "../saved/draft/heads.js";

import { applyDecision, instantAfter, release } from "./apply.js";
import { lockPoll } from "./locked.js";

/** Every poll that still occupies its workflow and that an earlier server reserved. */
const findLeft = `SELECT attempt.decision_id AS id FROM quasit_workflow_occupancy AS occupied
JOIN quasit_poll_attempt AS attempt ON attempt.decision_id = occupied.execution_id
CROSS JOIN quasit_workspace AS workspace
WHERE occupied.execution_kind = 'poll' AND occupied.end_at IS NULL
  AND attempt.owner_generation < workspace.owner_generation
ORDER BY attempt.reserved_at, attempt.decision_id`;

/** One transaction on the session that holds the database lock. */
type Transact = <Result>(work: (scope: Pick<DecisionScope, "db">) => Promise<Result>) => Promise<Result>;

/** Nobody can know how the source ended, whose process is gone and can do nothing more. */
const lost = {
  result: { kind: "unknown", excluded: true, reconciled: true },
  settled: false,
  availability: { kind: "open" },
} as const;

async function letGo(session: Queryable, decisionId: string) {
  const locked = await lockPoll(session, decisionId);
  if (!locked) {
    return;
  }
  const { attempt } = locked;
  const at = await instantAfter(session, attempt);
  if (attempt.disposition !== null) {
    await release(session, attempt, at);
    return;
  }
  const { disposition, ...decision } = decidePoll({ ...lost, now: at });
  if (disposition !== "pending") {
    await applyDecision(session, attempt, { ...decision, disposition }, { at });
  }
}

/**
 * Let go of every workflow that a poll of an earlier server occupies. One that was not decided is interrupted, and what
 * was decided stays. Only for the server that holds the database lock, whose owner generation is higher than that of
 * every server before it, since nothing of theirs can act any more.
 *
 * Each poll has a transaction of its own. Made again, also after it failed or was cut off, it does what is left.
 */
export async function reconcilePolls(transact: Transact) {
  const { rows } = await transact(({ db }) => guarded(db.query(findLeft)));
  for (const { id } of rows as { id: string }[]) {
    await transact(({ db }) => letGo(db, id));
  }
}

/**
 * Take over the polls for the server that holds the database lock by now: nobody decides one that an earlier server
 * reserved any more, and all of those let go of their workflows. Call it once, before any poll is reserved. Made again
 * after it failed, also by a commit that nobody knows the end of, it does what is left.
 */
export async function takeOverPolls(transact: Transact) {
  await transact(({ db }) => countOwner(db));
  await reconcilePolls(transact);
}
