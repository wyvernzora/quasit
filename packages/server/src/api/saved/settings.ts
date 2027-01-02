import type { Context, Hono } from "hono";

import type { LiveSettings, SettingsChanged } from "@quasit/api/internal";

import { acceptOperation } from "../../saved/activate/command/accept.js";
import { operate } from "../../saved/activate/operate.js";
import type { OperationOutcome } from "../../saved/activate/outcome.js";
import { decodeSettings } from "../../saved/activate/settings/form.js";
import { readHeadsWithSecrets } from "../../store/saved/draft/heads.js";
import { presentSets } from "../../store/saved/labels/store.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures, uncheckedFailure } from "./failures.js";
import { bodyInput } from "./request.js";
import type { SavedServices } from "./services.js";
import { wireRejection } from "./wire/rejection.js";
import { wireChange, wireSettings } from "./wire/settings.js";
import { windowAfter } from "./workspace.js";

/** All of it goes by one read of the heads: what they name never changes. How far it is in use is as of the answer. */
async function settingsNow(services: SavedServices, principal: string): Promise<LiveSettings> {
  const { reads } = services.operating;
  const { heads, held } = await readHeadsWithSecrets(reads);
  const { settingsId } = await activatedPair(reads, heads.liveId);
  const settings = decodeSettings(await settingsRow(reads, settingsId));
  const sets = new Set((await presentSets(reads)).map(({ setId }) => setId));
  const { isUnread, problems } = services.live.state();
  return {
    heads: wireHeads(heads),
    ownerGeneration: String(heads.ownerGeneration),
    requestWindow: await windowAfter(services, principal, heads),
    settingsId,
    ...wireSettings(settings, sets),
    builtins: services.starting.tools.map(({ id, tool }) => ({ id, name: tool.contract.name })),
    secrets: [...held],
    installation: { isUnread, unbuilt: problems.map(({ connectionId, code }) => ({ connectionId, code })) },
  };
}

type Conflict = Extract<OperationOutcome, { readonly state: "conflict" }>;

/** What of the request is so no more, beside what is so now. */
function failedOf({ precondition, expected, heads }: Conflict) {
  return precondition === "live"
    ? { precondition: "liveId" as const, expected, actual: heads.liveId }
    : { precondition, expected, actual: String(heads.ownerGeneration) };
}

/** Tells what became of a change of the settings. */
export function told(c: Context, outcome: OperationOutcome) {
  const { requestId } = outcome;
  switch (outcome.state) {
    case "completed": {
      const { state, actor, result, heads } = outcome;
      const changed = { state, requestId, actor, result: wireChange(result), heads: wireHeads(heads) };
      return answer(c, changed satisfies SettingsChanged);
    }
    case "pending":
      return answer(c, { state: outcome.state, requestId, heads: wireHeads(outcome.heads) }, 202);
    case "conflict": {
      const failed = failedOf(outcome);
      return refuse(c, { ...failures.stale, requestId, failed, heads: wireHeads(outcome.heads) });
    }
    case "rejected":
      return refuse(c, { code: "rejected", requestId, rejections: outcome.rejections.map(wireRejection) });
    case "refused":
      return refuse(c, failures[outcome.reason]);
    case "unavailable":
      return refuse(c, uncheckedFailure(outcome.reason));
  }
}

/**
 * Check a change once more where what it was checked with became another between the check and the commit, as when a
 * connection that was just added tells its tools. The second time it is decided from the start, by what is so then.
 */
async function operateAnew(...asked: Parameters<typeof operate>) {
  const outcome = await operate(...asked);
  return outcome.state === "unavailable" && outcome.reason === "context_changed" ? operate(...asked) : outcome;
}

export function settingsRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const { operating, live, reader, installationId } = services;
  const settingsPath = "/v2/settings";
  const changesPath = "/v2/settings/changes";
  app.get(settingsPath, allowed(services, operating.mayOperate), async c =>
    answer(c, await settingsNow(services, c.var.principal)),
  );
  app.post(changesPath, allowed(services, operating.mayOperate), async c => {
    const command = await acceptOperation(reader, bodyInput(c), { principal: c.var.principal, installationId });
    return told(c, await operateAnew({ ...operating, gates: live.gates }, command));
  });
  return [
    [settingsPath, "GET, HEAD"],
    [changesPath, "POST"],
  ];
}
