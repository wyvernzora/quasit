import { listSavedRuns, type ListSavedRunsParams, type SavedRun } from "@quasit/api/internal";

import { via } from "../api/client.js";

/** How many rows a list shows at first, and how many more each look at older runs is for. */
export const pageSize = 50;

/** The most rows a list shows; past it, narrowing the filters shows older runs. */
export const rowCeiling = 500;

/** How many requests one look at older runs makes. Each looks at a bounded number of runs, and can find few or none. */
const requestsAtOnce = 3;

/** The runs found so far, newest first, and where the older ones begin that were not looked at, if there can be any. */
export interface Found {
  readonly runs: readonly SavedRun[];
  readonly next?: string;
  /** How many requests it took to come so far, which reading it again does not change. */
  readonly requests: number;
}

export const nothingYet: Found = { runs: [], requests: 0 };

interface Look {
  readonly query: ListSavedRunsParams;
  /** Ends the request, and the look with it. */
  readonly signal: AbortSignal;
}

/** What one more request finds after `found`, which is at most `limit` runs. */
async function readOn({ query, signal }: Look, found: Found, limit: number): Promise<Found> {
  const after = found.next !== undefined && { after: found.next };
  const { runs, next } = await listSavedRuns({ ...query, limit, ...after }, { via, signal });
  signal.throwIfAborted();
  return { runs: [...found.runs, ...runs], ...(next !== undefined && { next }), requests: found.requests + 1 };
}

/** Look for a page more of older runs, and answer after each request what was found by then. */
export async function* readOlder(look: Look, from: Found): AsyncGenerator<Found, void> {
  const wanted = Math.min(from.runs.length + pageSize, rowCeiling);
  let found = from;
  do {
    found = await readOn(look, found, wanted - found.runs.length);
    yield found;
  } while (found.next !== undefined && found.runs.length < wanted && found.requests < from.requests + requestsAtOnce);
}

/**
 * Read what is shown again from the beginning: as many runs as are shown, or a page. What can have changed is not only
 * the newest runs, so nothing of before is kept. This takes no more requests than it took to come so far, also if the
 * last runs are not found again with them, as more new ones than that came. They follow what `next` says then.
 */
export async function readAgain(look: Look, { runs, requests }: Found): Promise<Found> {
  const wanted = Math.max(runs.length, pageSize);
  let read = nothingYet;
  do {
    read = await readOn(look, read, wanted - read.runs.length);
  } while (read.next !== undefined && read.runs.length < wanted && read.requests < requests);
  return { ...read, requests };
}
