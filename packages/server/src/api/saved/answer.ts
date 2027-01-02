import type { Context, MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { SavedFailure, WorkspaceHeads as WireHeads } from "@quasit/api/internal";

import { signedZero } from "../../durable/encode-json.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import type { Asking } from "../guard.js";

import { failures } from "./failures.js";
import type { Right, SavedServices } from "./services.js";

export const statuses = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  expired: 410,
  limit: 413,
  unsupported_media_type: 415,
  rejected: 422,
  internal: 500,
  busy: 503,
  unavailable: 503,
  timeout: 504,
} as const satisfies Record<SavedFailure["code"], ContentfulStatusCode>;

/** What a task pins can hold a negative zero, which `c.json` would write as zero. */
export const answer = (c: Context, body: object, status: ContentfulStatusCode = 200) =>
  c.body(JSON.stringify(body, signedZero), status, { "Content-Type": "application/json" });

export const refuse = (c: Context, failure: SavedFailure) => answer(c, failure, statuses[failure.code]);

/** Without the count of the servers that had the installation, which is for whoever operates it. */
export const wireHeads = (heads: WorkspaceHeads): WireHeads => ({
  installationId: heads.installationId,
  restoreEpoch: heads.restoreEpoch,
  draftId: heads.draftId,
  liveId: heads.liveId,
  draftSeq: String(heads.draftSeq),
  codeSeq: String(heads.codeSeq),
  labelSeq: String(heads.labelSeq),
  visibleSeq: String(heads.visibleSeq),
});

/** Lets a request through whose sender has the right, before its body is read and again before it is answered. */
export function allowed({ saving }: SavedServices, right: Right): MiddlewareHandler<Asking> {
  return async (c, next) => {
    const isAllowed = () => right(saving.reads, c.var.principal);
    if (!(await isAllowed())) {
      return refuse(c, failures.unauthorized);
    }
    await next();
    if (!(await isAllowed())) {
      c.res = refuse(c, failures.unauthorized);
    }
    return undefined;
  };
}
