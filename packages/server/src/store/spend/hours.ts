import { codes, QuasitError } from "@quasit/core";

import { hourMs, tokenHours } from "../../engine/token-counts.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** What the requests to models that were charged in one whole UTC hour used. */
export interface SpentHour {
  /** The start of the hour, in the form of ISO 8601. */
  readonly from: string;
  /** What is known to be used, by the ID of the task that asked. A task of which nothing is known is not here. */
  readonly tokens: Readonly<Record<string, number>>;
  /** How many requests of each task have a use that nobody knows, which is not one of zero. Absent if there are none. */
  readonly unknown?: Readonly<Record<string, number>>;
}

interface TaskHour {
  readonly hour: number;
  readonly task: string;
  readonly tokens: number | null;
  readonly unknown: number;
}

const readHours = `SELECT floor(reserved_at / ${String(hourMs)}) * ${String(hourMs)} AS hour, task,
  sum(used_tokens)::float8 AS tokens,
  (count(*) FILTER (WHERE used_tokens IS NULL))::float8 AS unknown
FROM quasit_model_spend WHERE reserved_at >= $1 AND reserved_at < $2
GROUP BY hour, task ORDER BY hour, task COLLATE "C"`;

/**
 * The hours with a request from `from` on and before `to`, oldest first. Both are the start of a UTC hour, with at most
 * eight days between them. Those of test runs and of polls are counted too.
 */
export async function spentHours(db: Queryable, from: number, to: number): Promise<SpentHour[]> {
  const isWhole = [from, to].every(time => Number.isSafeInteger(time / hourMs));
  if (!isWhole || from >= to || to - from > tokenHours * hourMs) {
    throw new QuasitError(codes.invalid, `Not a range of 1 to ${String(tokenHours)} whole UTC hours`);
  }
  const { rows } = await guarded(db.query(readHours, [from, to]));
  const byHour = Map.groupBy(rows as TaskHour[], ({ hour }) => hour);
  return [...byHour].map(([hour, tasks]) => spentHour(hour, tasks));
}

function spentHour(hour: number, tasks: readonly TaskHour[]): SpentHour {
  // Entries, so that no text of a row reaches a prototype.
  const known = tasks.flatMap(({ task, tokens }) => (tokens === null ? [] : [[task, tokens] as const]));
  const unknown = tasks.flatMap(({ task, unknown: count }) => (count === 0 ? [] : [[task, count] as const]));
  return {
    from: new Date(hour).toISOString(),
    tokens: Object.fromEntries(known),
    ...(unknown.length > 0 && { unknown: Object.fromEntries(unknown) }),
  };
}
