import type { RunSummary } from "@quasit/api";
import type { SavedRun } from "@quasit/api/internal";

import { formatDuration } from "../format/durations.js";

import { isOngoing } from "./status.js";

/** A run's ID as the console shows it: the first eight characters of the UUID. */
export const shortRun = (runId: string) => runId.slice(0, 8);

/** A commit as the console shows it: its first seven characters. */
export const shortCommit = (commit: string) => commit.slice(0, 7);

/** What a request to start a run of `what` says when the server did not answer: the run may have started. */
export const mayHaveStartedText = (what: string) =>
  "The server did not answer, so a run of " + what + " may have started: look for it in Runs.";

/** Words, and where they lead when they name something that has a page. */
export interface Words {
  readonly text: string;
  readonly href?: string;
}

/** What stands for a name or a cause that the server does not tell. */
export const notKnown = "Not known";

/**
 * Who started a run, as the run table says it: the workflow by the name it had then, a test, a person by hand (and the
 * workflow when one was named), or the server reporting a failure.
 */
export function startedBy({ origin, workflow, test }: SavedRun): Words {
  switch (origin) {
    case "trigger":
      return { text: workflow?.name ?? "A workflow", href: "#workflows" };
    case "failure":
      return { text: "Told about a failure" };
    case "request":
      return { text: test ? "Test" : "By hand" + (workflow ? ", " + workflow.name : "") };
    default:
      return { text: notKnown };
  }
}

/** The same, as the run page's sub-line words it, before the run it reports when it names one. */
export function startedByLine(run: RunSummary): { readonly text: string; readonly run?: string } {
  if (run.origin === "trigger") {
    return { text: "started by " + (run.workflow?.name ?? "a workflow") };
  }
  if (run.origin === "failure") {
    return run.failedRun === undefined
      ? { text: "told about a failure" }
      : { text: "told about the failure of ", run: run.failedRun };
  }
  if (run.test) {
    return { text: "a test" };
  }
  return { text: "started by hand" + (run.workflow ? ", " + run.workflow.name : "") };
}

/** How long a run has had its turn, "… so far" while it goes on, or a dash for one that got none or ended unseen. */
export function tookText({ status, dequeuedAt, completedAt }: SavedRun, now: number) {
  if (dequeuedAt === undefined) {
    return "—";
  }
  if (completedAt !== undefined) {
    return formatDuration(Math.max(0, completedAt - dequeuedAt));
  }
  return isOngoing(status) ? formatDuration(Math.max(0, now - dequeuedAt)) + " so far" : "—";
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** The start of a day, in the browser's time zone. */
const day = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** When something happened, in the browser's time zone: "Today 09:13:58", "Yesterday 17:40:02", "24 Dec 07:00:00". */
export function startedText(at: number, now: number) {
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const when = days === 0 ? "Today" : days === 1 ? "Yesterday" : date.format(at);
  return when + " " + clock.format(at);
}

/** When a run got its turn, or when it was queued for one that has not, or never did. */
export function startText({ createdAt, dequeuedAt }: SavedRun, now: number) {
  if (dequeuedAt !== undefined) {
    return startedText(dequeuedAt, now);
  }
  const queued = startedText(createdAt, now);
  return "Queued " + queued.charAt(0).toLowerCase() + queued.slice(1);
}

/** The version a run ran: a draft, for a test run under an overlay, a commit, or neither. */
export type Version = { readonly draft: true } | { readonly commit: string } | undefined;

export function versionOf(run: RunSummary): Version {
  if (run.overlayDigest !== undefined) {
    return { draft: true };
  }
  return run.commit === undefined ? undefined : { commit: shortCommit(run.commit) };
}
