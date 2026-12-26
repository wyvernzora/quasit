import { type RunSummary, runStatuses } from "@quasit/core";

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

/** Long enough for any cursor this route writes for an engine's run IDs, short enough to refuse junk early. */
const maxCursor = 512;

/** Each known parameter at most once and never empty; `undefined` when one is given wrongly. */
export function listQuery(values: (name: string) => string[] | undefined): Query | undefined {
  const one = (name: string) => {
    const given = values(name);
    if (given === undefined) return { value: undefined };
    return given.length === 1 && given[0] !== "" ? { value: given[0] } : undefined;
  };
  const [limit, task, status, test, workflow, after] = ["limit", "task", "status", "test", "workflow", "after"].map(
    one,
  );
  if (!limit || !task || !status || !test || !workflow || !after) return undefined;
  const count = limit.value ?? "50";
  if (!/^[1-9]\d{0,2}$/.test(count) || Number(count) > 500) return undefined;
  if (status.value !== undefined && !(runStatuses as readonly string[]).includes(status.value)) return undefined;
  if (test.value !== undefined && test.value !== "true" && test.value !== "false") return undefined;
  const position = after.value === undefined ? undefined : readCursor(after.value);
  if (after.value !== undefined && !position) return undefined;
  const keep = (summary: RunSummary) =>
    (task.value === undefined || summary.task === task.value) &&
    (status.value === undefined || summary.status === status.value) &&
    (test.value === undefined || (summary.test === true) === (test.value === "true")) &&
    (workflow.value === undefined || summary.workflow?.id === workflow.value);
  return { limit: Number(count), keep, ...(position && { after: position }) };
}

/** Newest first by `startedAt`, then by `runId` in reverse code-unit order, so that the order is total. */
function newerFirst(a: Position, b: Position) {
  if (a[0] !== b[0]) return b[0] - a[0];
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

/** Opaque to clients: base64url of the JSON `[startedAt, runId]`. */
function writeCursor(at: Position) {
  return Buffer.from(JSON.stringify(at)).toString("base64url");
}

function readCursor(cursor: string): Position | undefined {
  if (cursor.length > maxCursor || !/^[\w-]+$/.test(cursor)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [startedAt, runId] = value as unknown[];
  return Number.isFinite(startedAt) && typeof runId === "string" ? [startedAt as number, runId] : undefined;
}
