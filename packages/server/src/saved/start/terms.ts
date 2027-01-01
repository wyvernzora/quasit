import { codes, QuasitError } from "@quasit/core";

import { authorityRows } from "../../store/saved/operations/authorities.js";
import { type ActivatedPair, heldSecrets } from "../../store/saved/operations/live.js";
import { liveTasks } from "../activate/effect/live-tasks.js";
import { reachOf } from "../activate/effect/reach.js";
import { type Situation, situationOf } from "../activate/effect/situation.js";
import type { SavedSettings } from "../activate/settings/form.js";
import { authorityKeys } from "../admit/access.js";
import type { Asked } from "../admit/asked.js";
import { runTerms, type TermsRead } from "../admit/terms.js";
import { coveringCheck } from "../recheck/covering.js";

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

/** The check that a live run of this root rests on, if there is one. */
const liveCheck = (reads: Admitting["reads"], live: ActivatedPair, situation: Situation, root: string) =>
  coveringCheck(
    reads,
    live,
    reachOf(situation, root).taskIds.flatMap(id => situation.tasks.get(id) ?? []),
  );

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
  { snapshotId, asked, test }: StartBasis,
): Promise<Pick<AllowedStart, "situation" | "evidence" | "terms">> {
  const { reads } = admitting;
  const situation = await situationUnder(admitting, snapshotId, settings, [asked.root]);
  const evidence = test?.evidence ?? (await liveCheck(reads, live, situation, asked.root));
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
