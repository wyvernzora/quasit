import type { ReadSavedRunStatsParams } from "@quasit/api";
import { codes, QuasitError } from "@quasit/core";

import { readRunPage, type RunPosition } from "../metadata.js";

import type { ReadBounds } from "./bounds.js";
import { readFacts, type RunSources } from "./facts.js";
import { classifiedRun } from "./run.js";
import { selectionFor, unfinishedStatuses } from "./selection.js";
import { type ClassifiedStats, classifiedTally } from "./tally.js";

export interface ClassifiedStatsQuery {
  readonly asked: ReadSavedRunStatsParams;
  readonly to: number;
  /** As that of a list. */
  readonly signal?: AbortSignal;
}

/**
 * The figures of `classifiedTally`, from one pass over the runs, newest first: all that were created since the window
 * before began, and then only the unfinished ones, however old. Once it asks for those alone it does not find one whose
 * status this release of the library does not know, which is then not counted as active. An unfinished run that was
 * created at `to` or later counts as active, in neither window. The place of a run never changes, so each is counted at
 * most once, as it was when its page was read.
 *
 * Rejects with `limit` if the runs do not end within the bounds, since a part of them is no total, and otherwise as a
 * list does.
 */
export async function readClassifiedStats(
  sources: RunSources,
  { asked, to, signal }: ClassifiedStatsQuery,
  { pageSize, maxPages }: ReadBounds = { pageSize: 1_000, maxPages: 1_000 },
): Promise<ClassifiedStats> {
  const tally = classifiedTally(asked, to);
  const selection = selectionFor(asked);
  let after: RunPosition | undefined;
  for (let read = 0; read < maxPages; read += 1) {
    signal?.throwIfAborted();
    const isPastWindows = after !== undefined && after.createdAt < tally.since;
    const { runs, next } = await readRunPage(sources, {
      ...selection,
      limit: pageSize,
      ...(isPastWindows && { statuses: unfinishedStatuses }),
      ...(after && { after }),
    });
    const facts = await readFacts(sources, runs);
    for (const run of runs) {
      tally.add(classifiedRun(run, facts));
    }
    if (!next) {
      return tally.answer();
    }
    after = next;
  }
  throw new QuasitError(codes.limit, "There are more runs than are counted for one answer");
}
