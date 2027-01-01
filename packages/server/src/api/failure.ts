import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { codes, QuasitError, RunError } from "@quasit/core";

/** The status of each code the API answers with. Any other code is answered as `internal`. */
const statuses: Readonly<Record<string, ContentfulStatusCode>> = {
  [codes.invalid]: 400,
  unauthenticated: 401,
  forbidden: 403,
  overlays_off: 403,
  publish_off: 403,
  not_found: 404,
  method_not_allowed: 405,
  not_fast_forward: 409,
  conflict: 409,
  stale: 409,
  behind: 409,
  running: 409,
  workspace_busy: 409,
  draft_dirty: 409,
  [codes.limit]: 413,
  unsupported_media_type: 415,
  rejected: 422,
  [codes.internal]: 500,
  poll_failed: 502,
  [codes.busy]: 503,
  [codes.closed]: 503,
  [codes.unavailable]: 503,
  [codes.timeout]: 504,
};

/**
 * Answer `{ code }` and the run, the request member or the source's failure `error` it is about, if any. A body never
 * carries a message.
 */
export function fail(c: Context, code: string, run: { runId?: string; member?: string; error?: string } = {}) {
  const status = statuses[code];
  return status === undefined ? c.json({ code: codes.internal, ...run }, 500) : c.json({ code, ...run }, status);
}

/**
 * Answer a failure by its Quasit code; any other exception is `internal`. A refusal of `start` names its run, which the
 * engine records for every refusal except a closed engine's, because that one admits and records nothing.
 */
export function failure(c: Context, error: unknown) {
  if (!(error instanceof QuasitError)) {
    return fail(c, codes.internal);
  }
  const recorded = error instanceof RunError && error.code !== codes.closed;
  return fail(c, error.code, recorded ? { runId: error.runId } : {});
}
