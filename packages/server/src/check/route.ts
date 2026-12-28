import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { type Overlay, overlayLimits } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { fail, failure } from "../api/failure.js";
import { globalRequest } from "../runs/route.js";
import { requestOverlay } from "../request/overlay.js";
import { jsonBody } from "../runs/request.js";
import { isObject } from "../request/test-plan.js";
import type { LogEntry } from "../triggers/run.js";

import type { CheckAnswer } from "./workspace.js";

export interface CheckRoute {
  /** Whether a request may carry an overlay, as `--overlays` allows. */
  readonly overlays: boolean;
  readonly check: (overlay: Overlay, signal: AbortSignal) => Promise<CheckAnswer>;
  /** A check's deadline in milliseconds, which also bounds the load under a test run's overlay. */
  readonly timeoutMs?: number;
  /** The working tree that a checked overlay is saved into, as `--save` allows. */
  readonly save?: string;
}

/**
 * Room for an overlay at the catalog's default limits even when every byte of its texts is sent as JSON's longest
 * escape, six bytes, with a mebibyte for its paths and punctuation.
 */
export const checkMaxBytes = 6 * overlayLimits.maxBytes + 1048576;

/** The ways a check stops short of an answer, each logged. */
const stopped: readonly string[] = [codes.timeout, codes.limit, codes.cancelled];

/** Answer a check that failed, logging one that stopped with its reason, which is all the entry holds. */
export function checkFailure(c: Context, error: unknown, log: (entry: LogEntry) => void) {
  if (error instanceof QuasitError && stopped.includes(error.code)) {
    log({ level: "error", msg: "check stopped", reason: error.code });
  }
  return failure(c, error);
}

/**
 * `POST /check` takes `{}` or `{ overlay }` and answers what the check found. It stops when its client goes away. A
 * check that stops is logged with its reason, which is all the entry holds.
 */
export function checkRoute(
  app: Hono,
  { overlays, check }: CheckRoute,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.post("/check", globalRequest, limited, async c => {
    const body = await jsonBody(c);
    if (!isObject(body) || Object.keys(body).some(key => key !== "overlay")) {
      return fail(c, codes.invalid);
    }
    const requested = requestOverlay(c, body, overlays);
    if (!("overlay" in requested)) {
      return requested;
    }
    const work = check(requested.overlay, c.req.raw.signal);
    // Shutdown waits for it, so the connections it lists stay open until it ends.
    track(
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    try {
      return c.json(await work);
    } catch (error) {
      return checkFailure(c, error, log);
    }
  });
}
