import { listSavedRuns, type SavedRun } from "@quasit/api/internal";

import { via } from "../api/client.js";

/** How many runs of one status are looked for, newest first. */
const mostRuns = 100;
/** How many requests that takes at most. Each looks at a bounded number of runs, and can find few or none. */
const requestsAtOnce = 3;

/** The runs of a day that ended in a way that needs attention, as far as they were looked for. */
export interface EndedRuns {
  readonly runs: readonly SavedRun[];
  /** The start of the day at which they were read. */
  readonly since: number;
  /** Some that were queued earlier than this were not looked at. */
  readonly lookedBackTo: number;
}

/** When a run ended, or was queued if no end is recorded. */
export const endedAt = ({ completedAt, createdAt }: SavedRun) => completedAt ?? createdAt;

async function lookBack(status: "failed" | "interrupted", since: number) {
  const runs: SavedRun[] = [];
  const oldest = () => runs.at(-1)?.createdAt ?? Infinity;
  let after: string | undefined;
  let requests = 0;
  do {
    const query = {
      status,
      test: "false",
      limit: mostRuns - runs.length,
      ...(after !== undefined && { after }),
    } as const;
    const page = await listSavedRuns(query, { via });
    runs.push(...page.runs);
    after = page.next;
    requests += 1;
  } while (after !== undefined && runs.length < mostRuns && requests < requestsAtOnce && oldest() >= since);
  return { runs, lookedBackTo: after === undefined ? -Infinity : oldest() };
}

/** The runs that failed or were interrupted and are no tests: all of them that were queued since `since`, if it can be. */
export async function readEndedRuns(since: number): Promise<EndedRuns> {
  const found = [await lookBack("failed", since), await lookBack("interrupted", since)];
  return {
    runs: found.flatMap(({ runs }) => runs),
    since,
    lookedBackTo: Math.max(...found.map(({ lookedBackTo }) => lookedBackTo)),
  };
}

/** Those that ended since the day began and are not marked as seen, the latest end first. */
export const unseenRuns = ({ runs, since }: EndedRuns, seen: Readonly<Record<string, number>>) =>
  runs.filter(run => endedAt(run) >= since && !(run.runId in seen)).sort((a, b) => endedAt(b) - endedAt(a));

/** Whether there can be more of today. One queued before the day began that ended since is not thought of. */
export const canMissRuns = ({ since, lookedBackTo }: EndedRuns) => lookedBackTo > since;

/** What marking failed runs as seen says. */
export const seenToast = (count: number) =>
  "Marked " + String(count) + (count === 1 ? " failed run" : " failed runs") + " as seen. They stay on the Runs page.";
