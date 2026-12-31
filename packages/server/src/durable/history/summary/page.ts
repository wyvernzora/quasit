import { type RunsAsked, runsKept } from "../../../runs/filter.js";
import type { RunMetadataPage, RunPosition } from "../metadata.js";

import type { ClassifiedStatus, RunFacts } from "./classification.js";
import { type ClassifiedRun, classifiedRun } from "./run.js";
import { servedSummary } from "./served.js";

export interface ClassifiedPageQuery {
  /** The most runs to answer, a positive integer. */
  readonly limit: number;
  readonly asked?: RunsAsked;
  readonly status?: ClassifiedStatus;
}

export interface ClassifiedPage {
  readonly runs: ClassifiedRun[];
  /** Where to read on, when runs follow. Unless this page was cut at its limit, none of them may match. */
  readonly next?: RunPosition;
  /** How many runs the page is short of its limit while there are more to read from `next`; 0 when it is done. */
  readonly missing: number;
}

/** The runs of a page that match, in its order. They are classified first, so a filter sees what a person would. */
export function classifiedPage(
  page: RunMetadataPage,
  facts: RunFacts,
  { limit, asked = {}, status }: ClassifiedPageQuery,
): ClassifiedPage {
  const kept = runsKept(asked);
  const matching = page.runs
    .map(run => classifiedRun(run, facts))
    .filter(run => (status === undefined || run.status === status) && kept(servedSummary(run)));
  const runs = matching.slice(0, limit);
  const last = runs.at(-1);
  const next = matching.length > limit && last ? { createdAt: last.createdAt, id: last.id } : page.next;
  return { runs, ...(next && { next }), missing: next ? limit - runs.length : 0 };
}
