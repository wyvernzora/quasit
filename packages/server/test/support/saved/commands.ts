import { randomUUID } from "node:crypto";

import type { Sender } from "@quasit/api";
import {
  changeSettings,
  examineReview,
  openReview,
  readLiveSettings,
  readWorkspace,
  saveDraft,
  type SaveRequest,
  type SettingsChangeRequest,
} from "@quasit/api/internal";

/** The ID for a command that is sent now. */
export const commandId = async (via: Sender) => `${(await readWorkspace({ via })).requestWindow}.${randomUUID()}`;

/** What a command came to. One that is pending fails the test. */
export function settled<Outcome extends { readonly state: string }>(outcome: Outcome) {
  if (outcome.state !== "completed") {
    throw new Error("The command is " + outcome.state);
  }
  return outcome as Extract<Outcome, { readonly state: "completed" }>;
}

/** Save these edits, by an author who has just read. */
export async function saved(via: Sender, edits: readonly object[], versions: readonly object[] = []) {
  const { installationId, restoreEpoch, draftSeq, codeSeq } = (await readWorkspace({ via })).heads;
  const seen = { installationId, restoreEpoch, draftSeq, codeSeq, versions, reads: [], absentNames: [] };
  const request = { ...seen, requestId: await commandId(via), edits } as unknown as SaveRequest;
  return settled(await saveDraft(request, { via })).result;
}

type Candidate = { readonly operation: "publication" } | { readonly operation: "rollback"; readonly targetId: string };

export const opened = async (via: Sender, candidate: Candidate = { operation: "publication" }) =>
  settled(await openReview({ ...candidate, requestId: await commandId(via), caseIds: [] }, { via })).result;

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
