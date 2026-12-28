import type { RunSummary } from "../api/client.js";
import type { Payload } from "../trace/events.js";
import { shortRun } from "../runs/words.js";

/**
 * Whether a run can be run again, which only one a person started by hand can, and otherwise the button's title and
 * the note under the calls, as the design words them. A test run is refused without either. Running again sends the
 * root's input, so a run whose input was not recorded whole cannot run again. While `starting`, the request to run
 * it again is in flight, so a second press would start a second run: it is disabled until the request settles.
 */
export function runAgain(
  run: RunSummary,
  input: Payload | undefined,
  starting = false,
): {
  readonly enabled: boolean;
  readonly title?: string;
  readonly note?: string;
} {
  if (run.origin === "request" && run.test) {
    return { enabled: false };
  }
  if (run.origin === "request") {
    if (input?.value !== undefined && !input.redactedPaths?.length) {
      return starting ? { enabled: false, title: "Starting it again…" } : { enabled: true };
    }
    return { enabled: false, title: "This run's input was not kept whole, so it cannot be run again." };
  }
  const by = run.origin === "trigger" ? run.workflow?.name : run.failedRun && shortRun(run.failedRun);
  return {
    enabled: false,
    title: "Only a run a person started can be run again.",
    note: "Run again is only for runs a person started. This one was started by " + (by ?? "Quasit") + ".",
  };
}
