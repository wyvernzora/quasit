import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { codes } from "@quasit/core";

/** The status of each code the API answers with. Any other code is answered as `internal`. */
const statuses: Readonly<Record<string, ContentfulStatusCode>> = {
  [codes.invalid]: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  stale: 409,
  [codes.limit]: 413,
  unsupported_media_type: 415,
  [codes.internal]: 500,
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
