import type { Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { OverlayCatalog } from "@quasit/catalog";
import { codes, type Engine, type RunHandle, type RunReader, type TaskCatalog } from "@quasit/core";

import { fail, failure } from "../api/failure.js";
import { checked } from "../request/check.js";
import { overlaysAllowed } from "../request/overlay.js";
import { testPlanFault } from "../request/test-plan.js";
import type { TokensKeeper } from "../engine/token-counts.js";
import type { LogEntry } from "../triggers/run.js";

import { runReads } from "./reads.js";
import type { Notifier } from "./failure-notifier.js";
import { overlaidTasks } from "./overlay.js";
import { jsonBody, runMember, type RunRequest } from "./request.js";
import { announceRun, startOptions, unknownTask } from "./start.js";

export interface RunRoutes {
  readonly engine: Engine;
  /**
   * Checked for the task before a run starts, because the engine refuses an unknown task as `unavailable`. With
   * `overlays`, it also loads the workspace under a test run's overlay.
   */
  readonly tasks: TaskCatalog & Partial<Pick<OverlayCatalog, "overlaid">>;
  /** Whether a test run may carry an overlay, as `--overlays` allows. */
  readonly overlays?: boolean;
  /** How long loading the tasks under an overlay may take, a check's deadline unless given. */
  readonly loadTimeoutMs?: number;
  readonly reader: RunReader;
  readonly notifier: Notifier;
  readonly log: (entry: LogEntry) => void;
  /** Keeps the outcome log of each run started, so shutdown can wait for it. */
  readonly track: (work: Promise<void>) => void;
  /** The largest body `POST /runs` reads, counted while reading, as it is when each request arrives. */
  readonly maxBytes: () => number;
  /** Reads the model tokens counted per task and hour, for `GET /runs/tokens`. */
  readonly tokens: TokensKeeper["hours"];
}

/**
 * The body limit of `POST /runs` when the settings set no `maxBytes`. It is the API's own and smaller than the
 * engine's default budget, because the API authenticates nobody and parsing a body costs far more than its size.
 */
export const defaultMaxBytes = 1048576;

/**
 * Replace the adapter's lightweight request with a global `Request`. `bodyLimit` wraps a body without a
 * `Content-Length` in `new Request(c.req.raw, ...)`, which throws on the lightweight one, because
 * `overrideGlobalObjects: false` leaves the global constructor unaware of it.
 */
export const globalRequest: MiddlewareHandler = async (c, next) => {
  const { url, method, headers, body, signal } = c.req.raw;
  c.req.raw = new Request(url, { method, headers, body, signal, duplex: "half" });
  await next();
};

/** The paths `runRoutes` serves, with the methods each allows. */
export const runPaths: [string, string][] = [
  ["/runs", "GET, HEAD, POST"],
  ["/runs/stats", "GET, HEAD"],
  ["/runs/tokens", "GET, HEAD"],
  ["/runs/:runId", "GET, HEAD"],
];

/** `POST /runs` starts a run without waiting for it. The routes of `runReads` only read history. */
export function runRoutes(app: Hono, routes: RunRoutes) {
  const { engine, tasks, reader, notifier, log, track, maxBytes } = routes;
  const announcing = { log, notifier, track };
  const overlaid = routes.overlays === true ? tasks.overlaid : undefined;
  const limited: MiddlewareHandler = (c, next) =>
    bodyLimit({ maxSize: maxBytes(), onError: answer => fail(answer, codes.limit) })(c, next);
  const allowed = overlaysAllowed(overlaid !== undefined, { amongOthers: true });
  app.post("/runs", globalRequest, limited, allowed, checked("startRun", undefined, runMember), async c => {
    const { task, input = {}, test, overlay } = (await jsonBody(c)) as RunRequest;
    const member = testPlanFault(test);
    if (member !== undefined) {
      return fail(c, codes.invalid, { member });
    }
    const overlayLoad = overlay && overlaid && (await overlaidTasks(c, overlay, overlaid, routes.loadTimeoutMs));
    if (overlayLoad && "answer" in overlayLoad) {
      return overlayLoad.answer;
    }
    // A catalog that cannot be read leaves the answer, and the failed run it records, to the engine.
    const snapshot = overlayLoad ? overlayLoad.snapshot : await tasks.snapshot().catch(() => undefined);
    if (unknownTask(snapshot, task)) {
      return fail(c, "not_found");
    }
    let handle: RunHandle;
    try {
      handle = await engine.start(task, input, startOptions(test, overlayLoad));
    } catch (error) {
      return failure(c, error);
    }
    const { runId } = handle;
    announceRun({ handle, runId, task, test }, announcing);
    return c.json({ runId }, 202);
  });
  runReads(app, reader, routes.tokens);
}
