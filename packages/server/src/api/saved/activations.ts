import type { Context, Hono } from "hono";

import type { Activation, PublicationCompleted, PublicationResult as WireResult } from "@quasit/api/internal";

import { acceptPublication } from "../../saved/publish/command.js";
import { publish } from "../../saved/publish/gated.js";
import type { PublicationResult } from "../../saved/publish/result.js";
import type { PublicationOutcome } from "../../saved/publish/select.js";
import { type ActivationRow, earlierActivations } from "../../store/saved/operations/activations.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures, reviewConflicts } from "./failures.js";
import { bodyInput, queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const pageSize = 50;

const queryParameters = queryOf("listActivations");

const wireActivation = ({ message, ...row }: ActivationRow): Activation => ({
  ...row,
  ...(message !== null && { message }),
});

/** Without the evidence that it was decided by. */
function wireResult(result: PublicationResult): WireResult {
  const { operation, reviewId, activationId, activation, predecessorId } = result;
  const { snapshotId, settingsId, codeSeq, activatedAt } = result;
  return {
    ...{ operation, reviewId, activationId, activationSeq: activation, predecessorId },
    ...{ snapshotId, settingsId, codeSeq, activatedAt },
  };
}

/** Tells what became of a publication or a rollback. */
export function told(c: Context, outcome: PublicationOutcome) {
  switch (outcome.state) {
    case "completed": {
      const { state, requestId, result, heads } = outcome;
      const completed = { state, requestId, result: wireResult(result), heads: wireHeads(heads) };
      return answer(c, completed satisfies PublicationCompleted);
    }
    case "pending": {
      const { state, requestId, heads } = outcome;
      return answer(c, { state, requestId, heads: wireHeads(heads) }, 202);
    }
    case "conflict": {
      const { requestId, reason, heads } = outcome;
      return refuse(c, { ...reviewConflicts[reason], requestId, heads: wireHeads(heads) });
    }
    case "refused":
      return refuse(c, failures[outcome.reason]);
  }
}

export function activationRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const { reader, reviewing, live } = services;
  const path = "/v2/activations";
  app.get(path, allowed(services, services.mayRead), async c => {
    const { after } = queryParameters(c) as { readonly after?: string };
    const found = await earlierActivations(services.saving.reads, { after, limit: pageSize + 1 });
    if (!found) {
      return refuse(c, failures.unknown);
    }
    const page = found.slice(0, pageSize);
    const next = found.length > page.length && page.at(-1)?.activationId;
    return answer(c, { activations: page.map(wireActivation), ...(next && { next }) });
  });
  app.post(path, allowed(services, reviewing.mayPublish), async c => {
    const command = await acceptPublication(reader, bodyInput(c), c.var.principal);
    return told(c, await publish({ ...reviewing, gates: live.gates }, command));
  });
  return [path, "GET, HEAD, POST"];
}
