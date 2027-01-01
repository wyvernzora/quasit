import type { SavedRun } from "@quasit/api/internal";

import { notKnown, startedByLine, startText, tookText } from "../runs/words.js";
import { shortName } from "../tasks/sets.js";

/** The run's sub-line: its task, who started it, when and how long it took. */
export function SubLine({ run }: { readonly run: SavedRun }) {
  const now = Date.now();
  const took = run.dequeuedAt === undefined ? "" : " · took " + tookText(run, now);
  return (
    <>
      <span title={run.task}>{run.task === undefined ? notKnown : shortName(run.task)}</span>
      {" · " + startedByLine(run) + " · " + startText(run, now) + took}
    </>
  );
}
