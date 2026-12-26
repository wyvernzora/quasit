import type { Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { OverlayCatalog } from "@quasit/catalog";
import { codes, type Engine, type RunHandle, type RunReader, type RunSummary, type TaskCatalog } from "@quasit/core";

import { fail, failure } from "./api-failure.js";
import type { Notifier } from "./failure-notifier.js";
import { listQuery, runPage } from "./run-list.js";
import { overlaidTasks } from "./run-overlay.js";
import { jsonBody, runRequest } from "./run-request.js";
import { isObject } from "./test-plan-request.js";
import { code } from "./trigger-poll.js";
import type { LogEntry } from "./trigger-run.js";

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
}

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

/** `POST /runs` starts a run without waiting for it. `GET /runs` and `GET /runs/<runId>` only read history. */
export function runRoutes(app: Hono, routes: RunRoutes) {
  const { engine, tasks, reader, notifier, log, track, maxBytes } = routes;
  const overlaid = routes.overlays === true ? tasks.overlaid : undefined;
  const limited: MiddlewareHandler = (c, next) =>
    bodyLimit({ maxSize: maxBytes(), onError: answer => fail(answer, codes.limit) })(c, next);
  app.post("/runs", globalRequest, limited, async c => {
    const body = await jsonBody(c);
    const given = isObject(body) && Object.hasOwn(body, "overlay");
    // Decided before anything in the body is read, as `POST /check` decides it.
    if (given && !overlaid) return fail(c, "overlays_off");
    const parsed = runRequest(body);
    if (!("request" in parsed)) return fail(c, codes.invalid, parsed);
    const { task, input, test } = parsed.request;
    const own = given && overlaid ? await overlaidTasks(c, body, overlaid, routes.loadTimeoutMs) : undefined;
    if (own && "answer" in own) return own.answer;
    // A catalog that cannot be read leaves the answer, and the failed run it records, to the engine.
    const snapshot = own ? own.snapshot : await tasks.snapshot().catch(() => undefined);
    if (snapshot && !snapshot.tasks.has(task)) return fail(c, "not_found");
    let handle: RunHandle;
    try {
      // A normal run is started exactly as it always was. A test run with an overlay reads only the overlaid tasks.
      const read = own && { tasks: { snapshot: () => Promise.resolve(own.snapshot) } };
      handle = await (test ? engine.start(task, input, { test, ...read }) : engine.start(task, input));
    } catch (error) {
      return failure(c, error);
    }
    const { runId } = handle;
    log({ level: "info", msg: "run started", runId, task, ...(test && { test: true }) });
    // A failed test run notifies nobody.
    if (!test) notifier.watch(task, handle);
    const finished = handle.result.then(() => "succeeded", code);
    track(
      finished.then(outcome => {
        const level = outcome === "succeeded" ? "info" : "error";
        log({ level, msg: "run finished", runId, task, outcome, ...(test && { test: true }) });
      }),
    );
    return c.json({ runId }, 202);
  });
  app.get("/runs", async c => {
    const query = listQuery(name => c.req.queries(name));
    if (!query) return fail(c, codes.invalid);
    // ponytail: reads every summary in history on each request, filtering and paging here, so its cost grows with
    // history. When history outgrows this, a page in the run reader contract, taking the filters, the position the
    // cursor names and the limit, would replace reading everything.
    const runs: RunSummary[] = [];
    for await (const summary of reader.list()) runs.push(summary);
    return c.json(runPage(runs, query));
  });
  app.get("/runs/:runId", async c => {
    const trace = await reader.read(c.req.param("runId"));
    if (!trace) return fail(c, "not_found");
    const { runId, task, startedAt, status, commit, test, overlayDigest, workflow, events, incompleteTail } = trace;
    const pinned = { ...(commit !== undefined && { commit }), ...(overlayDigest !== undefined && { overlayDigest }) };
    const run = { runId, task, startedAt, status, ...pinned, ...(test && { test }), ...(workflow && { workflow }) };
    return c.json({ run, events, ...(incompleteTail && { incompleteTail }) });
  });
}
