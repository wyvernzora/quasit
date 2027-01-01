import type { Hono } from "hono";

import type { SavedWorkspace } from "@quasit/api/internal";

import { issueSaveWindow } from "../../saved/commands/accept.js";
import { type PendingCheck, pendingCheck } from "../../store/saved/draft/check.js";
import { readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { activatedPair, databaseNow } from "../../store/saved/operations/live.js";
import { lastCheck } from "../../store/saved/validation/feedback.js";

import { allowed, answer, wireHeads } from "./answer.js";
import type { SavedServices } from "./services.js";

/** The window for what the reader of these heads sends next. */
export async function windowAfter({ saving, principal }: SavedServices, { restoreEpoch }: WorkspaceHeads) {
  const now = await databaseNow(saving.reads);
  return issueSaveWindow(saving.receiptKey, { restoreEpoch, principal, now });
}

const isOfDraft = ({ draftId, draftSeq }: WorkspaceHeads, { snapshotId, scope }: PendingCheck) =>
  snapshotId === draftId && scope.draft === draftSeq;

/** Whether the check is of this draft, by what the next one would go by. */
export async function isCurrentCheck({ saving }: SavedServices, heads: WorkspaceHeads, check: PendingCheck) {
  return isOfDraft(heads, check) && check.contextId === (await saving.contextOf(saving.reads)).contextId;
}

async function draftCheck(services: SavedServices, heads: WorkspaceHeads): Promise<SavedWorkspace["draftCheck"]> {
  const { reads } = services.saving;
  const pending = await pendingCheck(reads);
  // It is still owed where the context has changed meanwhile, and goes by the new one.
  if (pending && isOfDraft(heads, pending)) {
    return "pending";
  }
  const last = await lastCheck(reads);
  return last && (await isCurrentCheck(services, heads, last)) ? "checked" : "unchecked";
}

/** All of it goes by one read of the heads: what they name never changes, and a check says which draft it is of. */
async function workspaceNow(services: SavedServices): Promise<SavedWorkspace> {
  const { saving, rules, live, principal } = services;
  const { reads } = saving;
  const heads = await readHeads(reads);
  const { snapshotId, settingsId } = await activatedPair(reads, heads.liveId);
  const { isUnread, problems } = live.state();
  return {
    heads: wireHeads(heads),
    requestWindow: await windowAfter(services, heads),
    liveSnapshotId: snapshotId,
    settingsId,
    capabilities: {
      save: await saving.maySave(reads, principal),
      check: await rules.mayCheck(reads, principal),
    },
    draftCheck: await draftCheck(services, heads),
    connections: { isUnread, unbuilt: problems.map(({ connectionId }) => connectionId) },
  };
}

export function workspaceRoutes(app: Hono, services: SavedServices): [string, string] {
  const path = "/v2/workspace";
  app.get(path, allowed(services, services.mayRead), async c => answer(c, await workspaceNow(services)));
  return [path, "GET, HEAD"];
}
