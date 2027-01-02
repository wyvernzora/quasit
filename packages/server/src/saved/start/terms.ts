import { codes, QuasitError } from "@quasit/core";

import { authorityRows } from "../../store/saved/operations/authorities.js";
import { type ActivatedPair, heldSecrets } from "../../store/saved/operations/live.js";
import { liveTasks } from "../activate/effect/live-tasks.js";
import { distinct, reachOf } from "../activate/effect/reach.js";
import { type Situation, situationOf } from "../activate/effect/situation.js";
import type { SavedSettings } from "../activate/settings/form.js";
import { authorityKeys } from "../admit/access.js";
import type { Asked } from "../admit/asked.js";
import { runTerms, type TermsOutcome, type TermsRead } from "../admit/terms.js";
import type { ObjectId } from "../identity/ids.js";
import { coveringCheck, coveringChecks } from "../recheck/covering.js";

import type { AllowedStart } from "./argument.js";
import type { StartBasis } from "./basis.js";
import { RefusedStart } from "./refused.js";
import type { Admitting } from "./start.js";

/** The limits are those of stored settings, so of what the terms are of only the grants of a test can be invalid. */
function outcomeOf(read: TermsRead, asked: Asked) {
  try {
    return runTerms(read, asked);
  } catch (error) {
    if (asked.kind === "test" && error instanceof QuasitError && error.code === codes.invalid) {
      throw new RefusedStart({ code: "grants_refused", kind: "task", id: asked.root });
    }
    throw error;
  }
}

/** What a check has to be of for a live run of this root to rest on it. */
const reachedTasks = (situation: Situation, root: string) =>
  reachOf(situation, root).taskIds.flatMap(id => situation.tasks.get(id) ?? []);

/** All that these roots lead to under the settings, and the secrets that have a value now. */
export async function situationUnder(
  { reads, tools }: Pick<Admitting, "reads" | "tools">,
  snapshotId: string,
  settings: SavedSettings,
  roots: readonly string[],
) {
  const tasks = await liveTasks(reads, snapshotId, roots);
  const builtins = tools.map(({ id, tool }) => ({ id, name: tool.contract.name }));
  return situationOf(settings, tasks, builtins, await heldSecrets(reads));
}

/** Throws a `RefusedStart` for a run that has no terms under these settings. They have to be read before this. */
export async function allowedTerms(
  admitting: Pick<Admitting, "reads" | "tools">,
  live: ActivatedPair,
  settings: SavedSettings,
  { snapshotId, asked, test, answers }: StartBasis,
): Promise<Pick<AllowedStart, "situation" | "evidence" | "terms">> {
  const { reads } = admitting;
  // Of a task that is answered for, what it gives is read too.
  const answered = answers.flatMap(({ target }) => (target.kind === "task" ? [target.id] : []));
  const situation = await situationUnder(admitting, snapshotId, settings, [asked.root, ...answered]);
  const evidence = test?.evidence ?? (await coveringCheck(reads, live, reachedTasks(situation, asked.root)));
  const authorities = await authorityRows(reads, authorityKeys(situation, asked.root));
  const outcome = outcomeOf({ situation, checked: evidence?.subject.tasks ?? [], authorities }, asked);
  if (outcome.state === "refused") {
    throw new RefusedStart(...outcome.refusals);
  }
  if (!evidence) {
    throw new QuasitError(codes.internal, "A run has terms that no check is behind");
  }
  return { situation, evidence, terms: outcome.terms };
}

/** What a live run of each of these roots may use, or what refuses it, under a situation that has what they lead to. */
export async function liveOutcomes(
  reads: Admitting["reads"],
  live: ActivatedPair,
  situation: Situation,
  roots: readonly ObjectId[],
): Promise<ReadonlyMap<string, TermsOutcome>> {
  const checks = await coveringChecks(reads, live, new Map(roots.map(root => [root, reachedTasks(situation, root)])));
  const authorities = await authorityRows(reads, distinct(roots.flatMap(root => authorityKeys(situation, root))));
  return new Map(
    roots.map(root => {
      const checked = checks.get(root)?.subject.tasks ?? [];
      return [root, runTerms({ situation, checked, authorities }, { kind: "live", root })];
    }),
  );
}
