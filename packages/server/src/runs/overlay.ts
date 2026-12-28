import type { Context } from "hono";

import { type OverlayCatalog, overlayDigest } from "@quasit/catalog";
import { codes, QuasitError, type TaskSnapshot } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { failure } from "../api/failure.js";
import { bounded } from "../check/queue.js";
import { requestOverlay } from "../request/overlay.js";
import { readable } from "../workspace/repository-read.js";

/**
 * The tasks a test run with an overlay reads: the workspace as the overlay changes it, loaded with the checks every
 * load of the workspace gets and named by the overlay's digest, or the answer that refuses it. Only that run reads the
 * snapshot, so nothing else sees the changes and no trigger of theirs registers. A load the overlay makes fail is
 * answered as an overlay the catalog refuses, with the catalog's message, which names the path at fault, unless git
 * failed to read the repository, which is `unavailable`. The load has a check's deadline and stops when the client
 * goes away, answered as a check that stops is.
 */
export async function overlaidTasks(
  c: Context,
  body: Readonly<Record<string, unknown>>,
  overlaid: OverlayCatalog["overlaid"],
  timeoutMs = checkLimits.timeoutMs,
): Promise<{ snapshot: TaskSnapshot } | { answer: Response }> {
  const requested = requestOverlay(c, body, true);
  if (!("overlay" in requested)) {
    return { answer: requested };
  }
  const { overlay } = requested;
  try {
    const loaded = await bounded(Date.now() + timeoutMs, c.req.raw.signal, () => readable(() => overlaid(overlay)));
    return { snapshot: { ...loaded, overlayDigest: overlayDigest(overlay) } };
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      return { answer: c.json({ code: error.code, message: error.message }, 400) };
    }
    return { answer: failure(c, error) };
  }
}
