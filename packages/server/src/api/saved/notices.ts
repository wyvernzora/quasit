import type { Context, Hono } from "hono";

import type { PendingNotice, PendingNoticePage } from "@quasit/api/internal";

import { compileWire, wireSchema } from "../../request/wire.js";
import { cursorValue, writeCursor } from "../../runs/list.js";
import type { FailureKey } from "../../store/notices/events.js";
import { type PendingFailure, pendingFailures } from "../../store/notices/pending.js";

import { allowed, answer } from "./answer.js";
import { inTime } from "./deadline.js";
import { FormRefusal, queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const pageSize = 50;

const queryParameters = queryOf("listPendingNotices");

const isPlace = compileWire<[number, FailureKey["kind"], string, string]>({
  ...{ type: "array", minItems: 4, items: false },
  prefixItems: [{ type: "number" }, ...["FailureKind", "SavedId", "FailureEpisode"].map(wireSchema)],
});

function placeOf(cursor: string) {
  const value = cursorValue(cursor);
  if (!isPlace(value) || !value[2].isWellFormed()) {
    throw new FormRefusal("malformed");
  }
  const [occurredAt, kind, subject, episode] = value;
  return { occurredAt, kind, subject, episode };
}

function wireNotice({ notices }: SavedServices, pending: PendingFailure): PendingNotice {
  const { task, workflowId, ...failure } = pending;
  const blockers = new Set(notices.blockers(failure)?.map(({ code }) => code));
  return {
    ...failure,
    ...(task !== null && { task }),
    ...(workflowId !== null && { workflowId }),
    ...(blockers.size > 0 && { blockers: [...blockers] }),
  };
}

async function noticePage(services: SavedServices, after: string | undefined): Promise<PendingNoticePage> {
  const place = after === undefined ? {} : { after: placeOf(after) };
  // One more than are told, so that it is known whether others follow.
  const found = await pendingFailures(services.saving.reads, { limit: pageSize + 1, ...place });
  const page = found.slice(0, pageSize);
  const last = found.length > page.length ? page.at(-1) : undefined;
  return {
    notices: page.map(failure => wireNotice(services, failure)),
    ...(last && { next: writeCursor([last.occurredAt, last.kind, last.subject, last.episode]) }),
  };
}

async function listPending(c: Context, services: SavedServices) {
  const { after } = queryParameters(c) as { readonly after?: string };
  return answer(c, await inTime(c.req.raw.signal, () => noticePage(services, after)));
}

export function noticeRoutes(app: Hono, services: SavedServices): [string, string][] {
  const path = "/v2/notices";
  app.get(path, allowed(services, services.mayRead), c => listPending(c, services));
  return [[path, "GET, HEAD"]];
}
