import type { SavedRun } from "@quasit/api/internal";

import { notKnown, startedByLine, startText, tookText } from "../runs/words.js";

/** The run's sub-line: its task, who started it, when and how long it took. */
export function SubLine({ run }: { readonly run: SavedRun }) {
  const now = Date.now();
  const took = run.dequeuedAt === undefined ? "" : " · took " + tookText(run, now);
  return <>{(run.task ?? notKnown) + " · " + startedByLine(run) + " · " + startText(run, now) + took}</>;
}
