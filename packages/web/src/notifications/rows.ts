import type { SavedRun } from "@quasit/api/internal";

import { runHash } from "../routes/hashes.js";
import { statusLook } from "../runs/status.js";
import { shortRun, startText } from "../runs/words.js";

/** The page that a row opens, and the words of its button. */
export interface Open {
  readonly text: string;
  readonly href: string;
}

/** A row of the Notifications screen: a failed run or a problem, as the design's grid lays it out. */
export interface AttentionRow {
  readonly key: string;
  readonly problem: boolean;
  readonly kind: string;
  readonly subject: string;
  readonly detail: string;
  readonly when: string;
  readonly open?: Open | undefined;
}

export const openAt = (name: string, href: string): Open => ({ text: "Open " + name, href });

/** The row of a run that failed or was interrupted, with how it did. */
export function runRow(run: SavedRun, detail: string, now: number): AttentionRow {
  const { runId, status, task, automation } = run;
  const short = shortRun(runId);
  const at = startText(run, now);
  return {
    ...{ key: "run " + runId, problem: false, detail },
    kind: statusLook(status).word + " run",
    subject: short + (task === undefined ? "" : " of " + task),
    when: automation ? automation.name + ", " + at : at,
    open: openAt("run " + short, runHash(runId)),
  };
}
