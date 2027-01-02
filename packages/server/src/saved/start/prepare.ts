import { codes, QuasitError } from "@quasit/core";

import type { RunSelectors, SelectedTask } from "../../durable/admission/selectors.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { isId } from "../../durable/frames/saved-run/rules.js";
import { applicationName, runQueue, testQueue } from "../../durable/library.js";
import { runWorkflowName } from "../../durable/workflow.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import {
  actionGeneration,
  type ActivatedPair,
  activatedPair,
  databaseNow,
  settingsRow,
} from "../../store/saved/operations/live.js";
import { requirePrincipal } from "../../store/saved/receipts/request-id.js";
import { gateIds } from "../activate/decide/gates.js";
import { decodeSettings } from "../activate/settings/form.js";

import { answerRefusals } from "./answers.js";
import { type AllowedStart, refusedInput, sealedArgument } from "./argument.js";
import { liveBasis, testBasis } from "./basis.js";
import { type Given, givenBy } from "./given.js";
import { RefusedStart } from "./refused.js";
import type { Admitting, PreparedStart, Preparing, Start } from "./start.js";
import { allowedTerms } from "./terms.js";

/** Everything that can refuse the run but what it is given. */
async function allowedStart(admitting: Admitting, start: Start, live: ActivatedPair): Promise<AllowedStart> {
  const { reads } = admitting;
  const stored = await settingsRow(reads, live.settingsId);
  const settings = decodeSettings(stored);
  const given = givenBy(start, settings, await databaseNow(reads));
  const basis = start.kind === "test" ? await testBasis(admitting, start) : liveBasis(live, given.root);
  return {
    ...{ start, given, basis, settings: { id: stored.id, digest: stored.digest } },
    ...(await allowedTerms(admitting, live, settings, basis)),
  };
}

/** A wrong input is told with the wrong answers, so that all can be put right at once. By itself the sealing tells of it. */
function requireAnswers(admitting: Admitting, allowed: AllowedStart) {
  const refusals = answerRefusals(admitting, allowed);
  if (refusals.length > 0) {
    throw new RefusedStart(...refusedInput(allowed.situation, allowed.given), ...refusals);
  }
}

async function guardedAutomation(
  { reads }: Pick<Admitting, "reads">,
  { automation }: Given,
): Promise<PreparedStart["automation"]> {
  if (!automation) {
    return null;
  }
  const { id, overlap } = automation;
  const action = await actionGeneration(reads, id);
  if (action === undefined) {
    throw new RefusedStart({ code: "unknown_automation", kind: "automation", id });
  }
  return { id, action, overlap };
}

/** What lists of runs show and filter by. Nobody who asked and nothing of what the run is given is among it. */
const labelsOf = ({ basis, origin }: RunSelectors, root: SelectedTask | undefined, { automation }: Given) => ({
  ...{ task: root?.name, taskId: root?.id, origin },
  ...(automation && { workflowId: automation.id, workflowName: automation.name }),
  ...(basis.kind === "test" && { test: true }),
});

const queuedAs = (workflowID: string, { selectors, limits }: SavedRunBody, given: Given): PreparedStart["queued"] => ({
  ...{ workflowID, workflowName: runWorkflowName, applicationName },
  queueName: selectors.basis.kind === "test" ? testQueue : runQueue,
  ...{ appVersion: selectors.epoch, workflowTimeoutMS: limits.timeoutMs },
  attributes: labelsOf(selectors, selectors.tasks[0], given),
});

/** What the run needs beside what it was given: the secrets of its connections, and that nothing it uses is changing. */
export function needsOf({
  situation,
  terms,
  given,
}: Pick<AllowedStart, "situation" | "terms"> & { readonly given: Pick<Given, "automation"> }): Pick<
  PreparedStart,
  "secrets" | "gates"
> {
  const ids = terms.connections.map(({ id }) => id);
  return {
    secrets: [...new Set(ids.flatMap(id => situation.connections.get(id)?.auth?.secret ?? []))],
    gates: [
      gateIds.server,
      ...(given.automation ? [gateIds.automation(given.automation.id)] : []),
      ...ids.map(gateIds.connection),
    ],
  };
}

async function preparedRun(
  admitting: Admitting,
  id: string,
  start: Start,
  live: ActivatedPair,
): Promise<PreparedStart> {
  const allowed = await allowedStart(admitting, start, live);
  requireAnswers(admitting, allowed);
  const { given, basis } = allowed;
  const automation = await guardedAutomation(admitting, given);
  const { body, sealed, digest } = await sealedArgument(admitting, id, allowed);
  const { selectors, authorities } = body;
  return {
    ...{ kind: start.kind, activationId: live.activationId, sealed, authorities, automation },
    ...needsOf(allowed),
    admission: { id, digest, selectors, automationId: body.workflow, actor: given.actor },
    test: basis.test,
    queued: queuedAs(id, body, given),
  };
}

/**
 * Do all that takes time for a run that is to have this ID, outside any transaction and without writing anything. What
 * it answers is only for `admitStart`, which finds out whether it still is so. Whatever the caller, the settings or the
 * tasks are to blame for is refused here, and named by IDs.
 */
export async function prepareStart(admitting: Admitting, runId: string, start: Start): Promise<Preparing> {
  if (!isId(runId) || !runId.isWellFormed()) {
    throw new QuasitError(codes.invalid, "A run needs another ID");
  }
  if ("actor" in start) {
    requirePrincipal(start.actor);
  }
  const { reads } = admitting;
  const live = await activatedPair(reads, (await readHeads(reads)).liveId);
  try {
    return { state: "ready", run: await preparedRun(admitting, runId, start, live) };
  } catch (error) {
    if (error instanceof RefusedStart) {
      return { state: "refused", activationId: live.activationId, refusals: error.refusals };
    }
    throw error;
  }
}
