import type { Hono } from "hono";

import type { SavedWorkspace } from "@quasit/api/internal";

import { issueSaveWindow } from "../../saved/commands/accept.js";
import { type HeadsAndCheck, headsAndCheck, type PendingCheck } from "../../store/saved/draft/check.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { presentSets } from "../../store/saved/labels/store.js";
import { activatedPair, databaseNow } from "../../store/saved/operations/live.js";
import { lastCheck } from "../../store/saved/validation/feedback.js";
import type { Asking } from "../guard.js";

import { allowed, answer, wireHeads } from "./answer.js";
import type { SavedServices } from "./services.js";

/** The window for what the reader of these heads sends next. */
export async function windowAfter({ saving }: SavedServices, principal: string, { restoreEpoch }: WorkspaceHeads) {
  const now = await databaseNow(saving.reads);
  return issueSaveWindow(saving.receiptKey, { restoreEpoch, principal, now });
}

const isOfDraft = ({ draftId, draftSeq }: WorkspaceHeads, { snapshotId, scope }: PendingCheck) =>
  snapshotId === draftId && scope.draft === draftSeq;

/** Whether the check is of this draft, by what the next one would go by. */
export async function isCurrentCheck({ saving }: SavedServices, heads: WorkspaceHeads, check: PendingCheck) {
  return isOfDraft(heads, check) && check.contextId === (await saving.contextOf(saving.reads)).contextId;
}

async function draftCheck(
  services: SavedServices,
  { heads, check }: HeadsAndCheck,
): Promise<SavedWorkspace["draftCheck"]> {
  // It is still owed where the context has changed meanwhile, and goes by the new one.
  if (check && isOfDraft(heads, check)) {
    return "pending";
  }
  const last = await lastCheck(services.saving.reads);
  return last && (await isCurrentCheck(services, heads, last)) ? "checked" : "unchecked";
}

/**
 * All of it goes by one read of the heads: what they name never changes, a check says which draft it is of, and the
 * sets can only be newer.
 */
async function workspaceNow(services: SavedServices, principal: string): Promise<SavedWorkspace> {
  const { saving, rules, live } = services;
  const { reads } = saving;
  const now = await headsAndCheck(reads);
  const { heads } = now;
  const { snapshotId, settingsId } = await activatedPair(reads, heads.liveId);
  const { isUnread, problems } = live.state();
  return {
    heads: wireHeads(heads),
    requestWindow: await windowAfter(services, principal, heads),
    liveSnapshotId: snapshotId,
    settingsId,
    sets: await presentSets(reads),
    capabilities: {
      save: await saving.maySave(reads, principal),
      check: await rules.mayCheck(reads, principal),
    },
    draftCheck: await draftCheck(services, now),
    connections: { isUnread, unbuilt: problems.map(({ connectionId }) => connectionId) },
    runs: services.runsState,
  };
}

export function workspaceRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/workspace";
  app.get(path, allowed(services, services.mayRead), async c =>
    answer(c, await workspaceNow(services, c.var.principal)),
  );
  return [path, "GET, HEAD"];
}
