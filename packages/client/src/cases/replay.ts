import type { Overlay } from "../checkout/overlay.js";
import { printable } from "../json/printable.js";

import type { FoundCase } from "./search.js";
import { replayCase } from "./verdict.js";

/** A name from the checkout as it is, or JSON-quoted when it holds a character JSON escapes, such as a control. */
const caseLabel = (name: string) => (JSON.stringify(name).slice(1, -1) === name ? name : JSON.stringify(name));

/** A reason as a line, with each control below space escaped too: a path from the checkout may hold one. */
const printableReason = (reason: string) =>
  printable(reason.replace(/[^ -￿]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));

export interface CaseReplay {
  readonly found: readonly FoundCase[];
  readonly named: readonly string[];
  readonly output: Pick<Console, "log" | "error">;
  readonly overlay: (warn: (line: string) => void) => Promise<Overlay | undefined>;
}

/**
 * Replay every case `found`, or those of the tasks `named`, one after another under the overlay `overlay` gives,
 * printing one line per case, `ok` or `FAIL` with its task and name, and the reasons of a failure below it. The overlay
 * is asked for only when there is a case to replay. Resolves with 1 when a case failed or a task named has none, and
 * with 0 otherwise.
 */
export async function replayCases(server: string, { found, named, output, overlay }: CaseReplay): Promise<number> {
  if (!named.length && !found.length) {
    output.log("No case was found under tasks/");
    return 0;
  }
  let failed = reportMissingTasks(found, named, output);
  const chosen = named.length ? found.filter(({ task }) => named.includes(task)) : found;
  const warn = (line: string) => {
    output.error(printable(line));
  };
  // One overlay for every case, so all of them replay the same files.
  const files = chosen.length ? await overlay(warn) : undefined;
  for (const saved of chosen) {
    const reasons = await replayCase(server, saved, files);
    failed ||= reasons.length > 0;
    printVerdict(saved, reasons, output);
  }
  return failed ? 1 : 0;
}

/** Print a line for each task named that has no case, and return whether there was one. */
function reportMissingTasks(found: readonly FoundCase[], named: readonly string[], output: Pick<Console, "error">) {
  const missing = named.filter(task => !found.some(saved => saved.task === task));
  for (const task of missing) {
    output.error(printable("No case was found for " + JSON.stringify(task)));
  }
  return missing.length > 0;
}

function printVerdict(saved: FoundCase, reasons: readonly string[], output: Pick<Console, "log">) {
  output.log(printable(`${reasons.length ? "FAIL" : "ok"} ${caseLabel(saved.task)} ${caseLabel(saved.name)}`));
  for (const reason of reasons) {
    output.log("  " + printableReason(reason));
  }
}
