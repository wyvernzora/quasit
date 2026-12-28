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
 * The server's five run statuses as the console's design draws them. An interrupted run looks as the design's stopped
 * one does; a call that never finished in a run that is over, which only an interruption leaves, looks the same.
 */
const looks: Readonly<Record<string, StatusLook>> = {
  succeeded: { icon: "ok", word: "Succeeded", tone: "text-ok", chip: "text-ok" },
  failed: { icon: "failed", word: "Failed", tone: "text-bad", chip: "bg-bad-fill text-bad" },
  running: { icon: "running", word: "Running", tone: "text-run", chip: "text-run" },
  interrupted: { icon: "stopped", word: "Interrupted", tone: muted, chip: muted },
  cancelled: { icon: "stopped", word: "Cancelled", tone: muted, chip: muted },
  unfinished: { icon: "stopped", word: "Interrupted", tone: muted, chip: muted },
  /** Not a status of the server's: what a workflow that has started no run shows for its last run. */
  notrun: { icon: "off", word: "Not run", tone: muted, chip: muted },
};

/** The look of a status, or the status itself in words for one this page does not know. */
export const statusLook = (status: string): StatusLook =>
  looks[status] ?? { icon: "info", word: status, tone: "", chip: muted };

/** The statuses the Status filter offers, in the design's order. */
export const filterStatuses = ["failed", "running", "succeeded", "interrupted", "cancelled"] as const;
