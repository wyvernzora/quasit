import type { Context, Hono } from "hono";

import type { DismissalCompleted, PendingNotice, PendingNoticePage } from "@quasit/api/internal";

import { compileWire, wireSchema } from "../../request/wire.js";
import { cursorValue, writeCursor } from "../../runs/list.js";
import { dismissNotice } from "../../runs/notices/dismiss.js";
import { acceptDismissal } from "../../runs/notices/dismissal/command.js";
import type { DismissalOutcome } from "../../runs/notices/dismissal/outcome.js";
import { storedKind, type ToldKind, toldKind } from "../../store/notices/events.js";
import { type PendingFailure, pendingFailures } from "../../store/notices/pending.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { bodyInput, FormRefusal, queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const pageSize = 50;

const queryParameters = queryOf("listPendingNotices");

const isPlace = compileWire<[number, ToldKind, string, string]>({
  ...{ type: "array", minItems: 4, items: false },
  prefixItems: [{ type: "number" }, ...["FailureKind", "SavedId", "FailureEpisode"].map(wireSchema)],
});

function placeOf(cursor: string) {
  const value = cursorValue(cursor);
  if (!isPlace(value) || !value[2].isWellFormed()) {
    throw new FormRefusal("malformed");
  }
  const [occurredAt, kind, subject, episode] = value;
  return { occurredAt, kind: storedKind(kind), subject, episode };
}

function wireNotice({ notices }: SavedServices, pending: PendingFailure): PendingNotice {
  const { task, automationId, ...failure } = pending;
  const blockers = new Set(notices.blockers(failure)?.map(({ code }) => code));
  return {
    ...failure,
    kind: toldKind(failure.kind),
    ...(task !== null && { task }),
    ...(automationId !== null && { automationId }),
    ...(blockers.size > 0 && { blockers: [...blockers] }),
  };
}

async function noticePage(services: SavedServices, after: string | undefined): Promise<PendingNoticePage> {
  const place = after === undefined ? {} : { after: placeOf(after) };
  // One more than are told, so that it is known whether others follow.
  const found = await pendingFailures(services.saving.reads, { limit: pageSize + 1, ...place });
  const notices = found.slice(0, pageSize).map(failure => wireNotice(services, failure));
  const last = found.length > notices.length ? notices.at(-1) : undefined;
  return {
    notices,
    ...(last && { next: writeCursor([last.occurredAt, last.kind, last.subject, last.episode]) }),
  };
}

async function listPending(c: Context, services: SavedServices) {
  const { after } = queryParameters(c) as { readonly after?: string };
  return answer(c, await inTime(c.req.raw.signal, () => noticePage(services, after)));
}

/** Tells what became of a dismissal. */
export function toldDismissal(c: Context, outcome: DismissalOutcome) {
  const { requestId } = outcome;
  switch (outcome.state) {
    case "completed": {
      const { disposition, decidedAt, suppression, runId } = outcome.result;
      const result = { disposition, decidedAt, ...(suppression && { suppression }), ...(runId && { runId }) };
      const completed = { state: outcome.state, requestId, result, heads: wireHeads(outcome.heads) };
      return answer(c, completed satisfies DismissalCompleted);
    }
    case "pending":
      return answer(c, { state: outcome.state, requestId, heads: wireHeads(outcome.heads) }, 202);
    case "refused":
      return refuse(c, failures[outcome.reason]);
  }
}

export function noticeRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const { operating, mayReadRun, reader } = services;
  const path = "/v2/notices";
  const dismissPath = "/v2/notices/dismiss";
  app.get(path, allowed(services, services.mayRead), c => listPending(c, services));
  app.post(dismissPath, allowed(services, services.mayRead), allowed(services, operating.mayOperate), async c => {
    const command = await acceptDismissal(reader, bodyInput(c), c.var.principal);
    return toldDismissal(c, await dismissNotice({ ...operating, mayReadRun }, command));
  });
  return [
    [path, "GET, HEAD"],
    [dismissPath, "POST"],
  ];
}
