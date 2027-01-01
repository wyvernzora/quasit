import { readRunPage, type RunPosition, stillThere } from "../metadata.js";

import type { ReadBounds } from "./bounds.js";
import { readFacts, type RunSources } from "./facts.js";
import { type ClassifiedPage, classifiedPage, type ClassifiedPageQuery } from "./page.js";
import { selectionFor } from "./selection.js";

export interface ClassifiedListQuery extends ClassifiedPageQuery {
  /** The list starts right after it. */
  readonly after?: RunPosition;
  /** Ends the reading between two pages once nobody waits for the answer. */
  readonly signal?: AbortSignal;
}

/**
 * The runs that match, newest first by creation time, then by ID in reverse code-unit order. The answer is short of its
 * limit, or empty, when so many pages were read before it was full: `missing` is then positive, and reading on from
 * `next` misses no run and repeats none.
 *
 * It is no snapshot. Each run is shown as it was when its page was read, and its place never changes, so none is
 * answered twice, and none is passed over that was there from the start and still matches when its page is read. One
 * that is created, or whose creation is committed, meanwhile may be answered or not, as may one that is deleted. Rejects
 * as `readRunPage` does, and as unavailable if anything that classifies a run cannot be read.
 */
export async function listClassifiedRuns(
  sources: RunSources,
  { after, signal, ...query }: ClassifiedListQuery,
  { pageSize, maxPages }: ReadBounds = { pageSize: 100, maxPages: 10 },
): Promise<ClassifiedPage> {
  const selection = selectionFor(query.asked ?? {}, query.status);
  const runs: ClassifiedPage["runs"] = [];
  let page: ClassifiedPage = { runs, ...(after && { next: after }), missing: query.limit };
  for (let read = 0; read < maxPages && page.missing > 0; read += 1) {
    signal?.throwIfAborted();
    const listed = await readRunPage(sources, {
      ...selection,
      limit: pageSize,
      ...(page.next && { after: page.next }),
    });
    const facts = await readFacts(sources, listed.runs);
    const runsLeft = await stillThere(sources, listed.runs);
    page = classifiedPage({ ...listed, runs: runsLeft }, facts, { ...query, limit: page.missing });
    runs.push(...page.runs);
  }
  return { ...page, runs };
}
