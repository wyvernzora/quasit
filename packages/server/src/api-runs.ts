import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import {
  codes,
  type Engine,
  type JsonObject,
  type RunHandle,
  type RunReader,
  type RunSummary,
  type TaskCatalog,
} from "@quasit/core";

import { fail, failure } from "./api-failure.js";
import type { Notifier } from "./failure-notifier.js";
import { code } from "./trigger-poll.js";
import type { LogEntry } from "./trigger-run.js";

export interface RunRoutes {
  readonly engine: Engine;
  /** Checked for the task before a run starts, because the engine refuses an unknown task as `unavailable`. */
  readonly tasks: TaskCatalog;
  readonly reader: RunReader;
  readonly notifier: Notifier;
  readonly log: (entry: LogEntry) => void;
  /** Keeps the outcome log of each run started, so shutdown can wait for it. */
  readonly track: (work: Promise<void>) => void;
  /** The largest body `POST /runs` reads, counted while reading. */
  readonly maxBytes: number;
}

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `{ task, input? }` with no other key, or undefined. */
function runRequest(body: unknown) {
  if (!isObject(body) || Object.keys(body).some(key => key !== "task" && key !== "input")) return undefined;
  const { task, input = {} } = body;
  return typeof task === "string" && isObject(input) ? { task, input } : undefined;
}

/** Malformed UTF-8 is refused rather than read as replacement characters the client did not send. */
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The body as JSON, or undefined when it is not UTF-8 JSON. */
export async function jsonBody(c: Context) {
  try {
    return JSON.parse(utf8.decode(await c.req.arrayBuffer())) as unknown;
  } catch {
    return undefined;
  }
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
export function runRoutes(app: Hono, { engine, tasks, reader, notifier, log, track, maxBytes }: RunRoutes) {
  const limited = bodyLimit({ maxSize: maxBytes, onError: c => fail(c, codes.limit) });
  app.post("/runs", globalRequest, limited, async c => {
    const request = runRequest(await jsonBody(c));
    if (!request) return fail(c, codes.invalid);
    const { task, input } = request;
    // A catalog that cannot be read leaves the answer, and the failed run it records, to the engine.
    const snapshot = await tasks.snapshot().catch(() => undefined);
    if (snapshot && !snapshot.tasks.has(task)) return fail(c, "not_found");
    let handle: RunHandle;
    try {
      handle = await engine.start(task, input);
    } catch (error) {
      return failure(c, error);
    }
    const { runId } = handle;
    log({ level: "info", msg: "run started", runId, task });
    notifier.watch(task, handle);
    const finished = handle.result.then(() => "succeeded", code);
    track(
      finished.then(outcome => {
        log({ level: outcome === "succeeded" ? "info" : "error", msg: "run finished", runId, task, outcome });
      }),
    );
    return c.json({ runId }, 202);
  });
  app.get("/runs", async c => {
    const limit = c.req.query("limit") ?? "50";
    if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 500) return fail(c, codes.invalid);
    // ponytail: reads every summary in history on each request, so its cost grows with history. Add paging to the
    // run reader contract, newest first, and pass the limit through when history outgrows this.
    const runs: RunSummary[] = [];
    for await (const summary of reader.list()) runs.push(summary);
    runs.sort((a, b) => b.startedAt - a.startedAt);
    return c.json({ runs: runs.slice(0, Number(limit)) });
  });
  app.get("/runs/:runId", async c => {
    const trace = await reader.read(c.req.param("runId"));
    if (!trace) return fail(c, "not_found");
    const { runId, task, startedAt, status, commit, events, incompleteTail } = trace;
    const run = { runId, task, startedAt, status, ...(commit !== undefined && { commit }) };
    return c.json({ run, events, ...(incompleteTail && { incompleteTail }) });
  });
}
