import type { SavedRun } from "@quasit/api/internal";

import type { IconName } from "../controls/icons.js";

/** How a status is drawn: its icon, its word, the colour of the mark and of the chip that stands for it. */
export interface StatusLook {
  readonly icon: IconName;
  readonly word: string;
  readonly tone: string;
  readonly chip: string;
}

const muted = "text-muted-foreground";

/**
 * The statuses of runs and of calls as the console's design draws them. An interrupted run looks as the design's stopped
 * one does, and so does a call of which nobody knows how it ended.
 */
const looks: Readonly<Record<string, StatusLook>> = {
  succeeded: { icon: "ok", word: "Succeeded", tone: "text-ok", chip: "text-ok" },
  failed: { icon: "failed", word: "Failed", tone: "text-bad", chip: "bg-bad-fill text-bad" },
  queued: { icon: "clock", word: "Queued", tone: muted, chip: muted },
  running: { icon: "running", word: "Running", tone: "text-run", chip: "text-run" },
  stopping: { icon: "stopped", word: "Stopping", tone: "text-warn", chip: "text-warn" },
  blocked: { icon: "broken", word: "Blocked", tone: "text-bad", chip: "bg-bad-fill text-bad" },
  skipped: { icon: "refused", word: "Skipped", tone: muted, chip: muted },
  interrupted: { icon: "stopped", word: "Interrupted", tone: muted, chip: muted },
  cancelled: { icon: "stopped", word: "Cancelled", tone: muted, chip: muted },
  unfinished: { icon: "stopped", word: "No known end", tone: muted, chip: muted },
  /** Not a status of the server's: what an automation that has started no run shows for its last run. */
  notrun: { icon: "off", word: "Not run", tone: muted, chip: muted },
};

/** The look of a status, or the status itself in words for one this page does not know. */
export const statusLook = (status: string): StatusLook =>
  looks[status] ?? { icon: "info", word: status, tone: "", chip: muted };

/** The statuses the Status filter offers: the design's in its order, and then those that only saved runs have. */
export const filterStatuses = [
  ...(["failed", "running", "succeeded", "interrupted", "cancelled"] as const),
  ...(["queued", "skipped", "stopping", "blocked"] as const),
] satisfies SavedRun["status"][];

const ongoing: readonly string[] = ["queued", "running", "stopping", "blocked"] satisfies SavedRun["status"][];

/** Whether a run with this status can still change, so that it is read again. */
export const isOngoing = (status: string) => ongoing.includes(status);
