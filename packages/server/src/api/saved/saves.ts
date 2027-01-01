import type { Context, Hono } from "hono";

import type {
  DraftCheckScope,
  FailedPrecondition,
  SaveCompleted,
  SaveResult as WireResult,
} from "@quasit/api/internal";

import { acceptSave } from "../../saved/commands/accept.js";
import type { SaveOutcome } from "../../saved/save/outcome.js";
import type { SaveResult } from "../../saved/save/result.js";
import { saveDraft } from "../../saved/save/save.js";
import type { PendingCheck } from "../../store/saved/draft/check.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures } from "./failures.js";
import { bodyInput } from "./request.js";
import type { SavedServices } from "./services.js";

export function wireCheck({ snapshotId, scope: { draft, coverage } }: PendingCheck): DraftCheckScope {
  const { changed, callers } = coverage === "all" ? { changed: [], callers: [] } : coverage;
  return {
    ...{ snapshotId, draftSeq: String(draft), isOfAllTasks: coverage === "all" },
    ...{ changed: [...changed], callers: [...callers] },
  };
}

/** Member by member, since what is stored can have more than an answer shows. */
const wireResult = (result: SaveResult): WireResult => ({
  draftId: result.draftId,
  tasks: [...result.tasks],
  cases: [...result.cases],
  removedTasks: [...result.removedTasks],
  removedCases: [...result.removedCases],
  diagnostics: [...result.diagnostics],
  omittedDiagnostics: result.omittedDiagnostics,
});

type Failed = Extract<SaveOutcome, { readonly state: "conflict" }>["failed"];

function wireFailed(failed: Failed): FailedPrecondition {
  switch (failed.precondition) {
    case "caseInventory": {
      const { precondition, taskId, actual } = failed;
      return { precondition, taskId, cases: [...actual] };
    }
    case "unchanged":
      return { ...failed, guard: typeof failed.guard === "string" ? [failed.guard] : [...failed.guard] };
    default:
      return failed;
  }
}

/** Tells what became of a save. */
export function told(c: Context, outcome: SaveOutcome) {
  switch (outcome.state) {
    case "completed": {
      const { state, requestId, actor, result, heads, check } = outcome;
      return answer(c, {
        ...{ state, requestId, actor, result: wireResult(result), heads: wireHeads(heads) },
        ...(check && { check: wireCheck(check) }),
      } satisfies SaveCompleted);
    }
    case "pending": {
      const { state, requestId, heads } = outcome;
      return answer(c, { state, requestId, heads: wireHeads(heads) }, 202);
    }
    case "conflict": {
      const { requestId, failed, heads } = outcome;
      const { precondition } = failed;
      const isUnfit = precondition === "oneMatch" || precondition === "textBytes";
      const failure = failures[isUnfit ? precondition : "stale"];
      return refuse(c, { ...failure, requestId, failed: wireFailed(failed), heads: wireHeads(heads) });
    }
    case "refused":
      return refuse(c, failures[outcome.reason]);
    case "busy":
      return refuse(c, failures.busy);
  }
}

export function saveRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/draft/saves";
  const { saving, reader, installationId } = services;
  app.post(path, allowed(services, saving.maySave), async c => {
    const command = await acceptSave(reader, bodyInput(c), { principal: c.var.principal, installationId });
    return told(c, await saveDraft(saving, command));
  });
  return [path, "POST"];
}
