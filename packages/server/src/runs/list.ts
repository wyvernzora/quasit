import type { ListRunsParams } from "@quasit/api";
import type { RunSummary } from "@quasit/core";

import { runsKept } from "./filter.js";

/** One page of `GET /runs`, and the cursor of the page after it when a matching run follows. */
export interface RunPage {
  readonly runs: RunSummary[];
  readonly next?: string;
}

interface Query {
  readonly limit: number;
  readonly keep: (summary: RunSummary) => boolean;
  readonly after?: Position;
}

type Position = readonly [startedAt: number, runId: string];

/**
 * The page `GET /runs` asks for, in parameters the API document has checked; `undefined` when `after` is no cursor
 * it can read.
 */
export function listQuery({ limit = 50, status, after, ...asked }: ListRunsParams): Query | undefined {
  const position = after === undefined ? undefined : readCursor(after);
  if (after !== undefined && !position) {
    return undefined;
  }
  const kept = runsKept(asked);
  const keep = (summary: RunSummary) => kept(summary) && (status === undefined || summary.status === status);
  return { limit, keep, ...(position && { after: position }) };
}

/** Newest first by `startedAt`, then by `runId` in reverse code-unit order, so that the order is total. */
function newerFirst(a: Position, b: Position) {
  if (a[0] !== b[0]) {
    return b[0] - a[0];
  }
  return a[1] === b[1] ? 0 : a[1] < b[1] ? 1 : -1;
}

const position = (summary: RunSummary): Position => [summary.startedAt, summary.runId];

/**
 * The page a query asks for, out of every summary given. A cursor names the position of the last run of the page
 * before, not the run itself, so a page follows it whether that run still exists or not, and runs started since sort
 * before it and never shift a later page.
 */
export function runPage(summaries: RunSummary[], query: Query): RunPage {
  const { after } = query;
  const matching = summaries
    .filter(summary => query.keep(summary) && (!after || newerFirst(after, position(summary)) < 0))
    .sort((a, b) => newerFirst(position(a), position(b)));
  const runs = matching.slice(0, query.limit);
  const last = runs.at(-1);
  return { runs, ...(matching.length > runs.length && last && { next: writeCursor(position(last)) }) };
}

/** Opaque to clients: base64url of the JSON of a place in a list, as `[startedAt, runId]`. */
export function writeCursor(at: readonly (number | string)[]) {
  return Buffer.from(JSON.stringify(at)).toString("base64url");
}

/** What a cursor holds, whatever it is. Undefined if that is no JSON. */
export function cursorValue(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** The position a cursor names, whose length and alphabet the API document has checked. */
export function readCursor(cursor: string): Position | undefined {
  const value = cursorValue(cursor);
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }
  const [startedAt, runId] = value as unknown[];
  return Number.isFinite(startedAt) && typeof runId === "string" ? [startedAt as number, runId] : undefined;
}
