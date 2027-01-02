import { randomUUID } from "node:crypto";

import type { Sender } from "@quasit/api";
import {
  acknowledgeReview,
  activateReview,
  changeSettings,
  examineReview,
  openReview,
  readLiveSettings,
  readWorkspace,
  requestRun,
  saveDraft,
  type SaveRequest,
  type SettingsChangeRequest,
  type StartRequest,
} from "@quasit/api/internal";

import { byIds, type Installed } from "./by-name.js";

/** The ID for a command that is sent now. */
export const commandId = async (via: Sender) => `${(await readWorkspace({ via })).requestWindow}.${randomUUID()}`;

/** What a command came to. One that is pending fails the test. */
export function settled<Outcome extends { readonly state: string }>(outcome: Outcome) {
  if (outcome.state !== "completed") {
    throw new Error("The command is " + outcome.state);
  }
  return outcome as Extract<Outcome, { readonly state: "completed" }>;
}

/** Save these edits, as `byIds` takes them, by an author who has just read. */
export async function saved(via: Sender, edits: readonly object[], versions: readonly object[] = []) {
  const { builtins, connections } = await readLiveSettings({ via });
  const named = connections.map(({ connectionId: id, name }) => ({ id, name }));
  const installed = { builtins, connections: named } as unknown as Installed;
  const { heads, sets } = await readWorkspace({ via });
  const { installationId, restoreEpoch, draftSeq, codeSeq } = heads;
  const seen = { installationId, restoreEpoch, draftSeq, codeSeq, versions };
  const request = {
    ...seen,
    requestId: await commandId(via),
    edits: byIds(edits, installed, new Set(sets.map(({ setId }) => setId))),
  } as unknown as SaveRequest;
  return settled(await saveDraft(request, { via })).result;
}

type Candidate = { readonly operation: "publication" } | { readonly operation: "rollback"; readonly targetId: string };

export const opened = async (
  via: Sender,
  candidate: Candidate = { operation: "publication" },
  caseIds: string[] = [],
) => settled(await openReview({ ...candidate, requestId: await commandId(via), caseIds }, { via })).result;

export async function finished(via: Sender, reviewId: string) {
  const outcome = await examineReview(reviewId, {}, { via });
  if (outcome.state !== "finished") {
    throw new Error("Not finished: " + JSON.stringify(outcome));
  }
  return outcome.view;
}

/** A request by an operator who has just read. */
export async function requestBy(via: Sender, changes: readonly object[], given: Partial<SettingsChangeRequest> = {}) {
  const { heads, ownerGeneration, requestWindow } = await readLiveSettings({ via });
  const { installationId, restoreEpoch, liveId } = heads;
  const seen = { installationId, restoreEpoch, ownerGeneration, liveId };
  const requestId = `${requestWindow}.${randomUUID()}`;
  return { ...seen, requestId, intent: "configure", changes, ...given } as SettingsChangeRequest;
}

/** Change the settings as they are now. One that is not carried out fails the test. */
export async function changed(
  via: Sender,
  changes: readonly object[],
  intent: SettingsChangeRequest["intent"] = "configure",
) {
  return settled(await changeSettings(await requestBy(via, changes, { intent }), { via }));
}

/** Review the draft by the results of these cases, accept all that the review asks for, and make it live. */
export async function published(via: Sender, caseIds?: string[]) {
  const { reviewId } = await opened(via, undefined, caseIds);
  const { required } = await finished(via, reviewId);
  await acknowledgeReview(reviewId, { itemIds: required.map(({ itemId }) => itemId) }, { via });
  const request = { operation: "publication", reviewId, message: "", requestId: await commandId(via) } as const;
  return settled(await activateReview(request, { via }));
}

/** A request to start a run, by somebody who has just read. */
export async function startRequest(via: Sender, start: StartRequest["start"]): Promise<StartRequest> {
  const { installationId, restoreEpoch } = (await readWorkspace({ via })).heads;
  return { installationId, restoreEpoch, requestId: await commandId(via), start };
}

/** Ask for the start of a run, and answer its ID. */
export const started = async (via: Sender, start: StartRequest["start"]) =>
  settled(await requestRun(await startRequest(via, start), { via })).result.runId;
