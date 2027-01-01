import { isDeepStrictEqual } from "node:util";

import { activatedPair, heldSecrets, settingsRow } from "../../store/saved/operations/live.js";
import { judge, type Judgement } from "../activate/decide/judgement.js";
import { rememberInputs } from "../activate/effect/input.js";
import { liveTasks } from "../activate/effect/live-tasks.js";
import { situationOf } from "../activate/effect/situation.js";
import { namedTasks } from "../activate/effect/workflow.js";
import { decodeSettings } from "../activate/settings/form.js";
import { contextIdOf } from "../check/context.js";

import type { Reviewing } from "./reviewing.js";
import type { ReviewSelection } from "./stored.js";

type Blocked = Judgement["blocked"][number];

/** What the candidate does to what the settings start: the workflows, and the failure task by an ID of null. */
export type ReviewedWorkflows = Pick<Judgement, "moves" | "broken" | "blocked">;

/** What of it the candidate does not newly break. */
function blockedBefore({ workflowId, blockers }: Blocked, broken: Judgement["broken"]): Blocked[] {
  const before = blockers.filter(blocker => !broken.some(one => isDeepStrictEqual(one, { ...blocker, workflowId })));
  return before.length > 0 ? [{ workflowId, blockers: before }] : [];
}

/**
 * Judge the code of the candidate beside what is live, both under the settings of the review. Nothing where the context
 * is no longer the one that it was opened in. What keeps a task from being executed is only known once it was prepared,
 * so the candidate has to be checked before. `held` has the names of the secrets that there were then.
 */
export async function judgeWorkflows(
  { reads, rules }: Pick<Reviewing, "reads" | "rules">,
  { snapshotId, liveId, settingsId, contextId }: ReviewSelection,
): Promise<{ readonly workflows: ReviewedWorkflows; readonly held: readonly string[] } | undefined> {
  const context = await rules.contextOf(reads, { kind: "review" });
  if (contextIdOf(context) !== contextId) {
    return undefined;
  }
  const settings = decodeSettings(await settingsRow(reads, settingsId));
  const held = await heldSecrets(reads);
  const sideOf = async (snapshot: string) => {
    const tasks = await liveTasks(reads, snapshot, namedTasks(settings));
    await rememberInputs(tasks, settings.workflows);
    return situationOf(settings, tasks, context.builtins, held);
  };
  const live = await activatedPair(reads, liveId);
  const { moves, broken, blocked } = judge(await sideOf(live.snapshotId), await sideOf(snapshotId));
  return { workflows: { moves, broken, blocked: blocked.flatMap(one => blockedBefore(one, broken)) }, held };
}
