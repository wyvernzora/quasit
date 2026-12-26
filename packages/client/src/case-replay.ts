import { findCases } from "./case-search.js";
import { replayCase } from "./case-verdict.js";
import type { Overlay } from "./checkout-overlay.js";
import { printable } from "./printable.js";

/** A name from the checkout as it is, or JSON-quoted when it holds a character JSON escapes, such as a control. */
const label = (name: string) => (JSON.stringify(name).slice(1, -1) === name ? name : JSON.stringify(name));

/** A reason as a line, with each control below space escaped too: a path from the checkout may hold one. */
const plain = (reason: string) =>
  printable(reason.replace(/[^ -￿]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));

/**
 * Replay every case of the workspace, or of the tasks `named`, one after another under the overlay `overlay` gives,
 * printing one line per case, `ok` or `FAIL` with its task and name, and the reasons of a failure below it. The overlay
 * is asked for only when there is a case to replay. Resolves with 1 when a case failed or a task named has none, and
 * with 0 otherwise.
 */
export async function replayCases(
  server: string,
  workspace: string,
  named: readonly string[],
  output: Pick<Console, "log" | "error">,
  overlay: (warn: (line: string) => void) => Promise<Overlay | undefined>,
): Promise<number> {
  const found = await findCases(workspace);
  if (!named.length && !found.length) {
    output.log("No case was found under tasks/");
    return 0;
  }
  const missing = named.filter(task => !found.some(saved => saved.task === task));
  for (const task of missing) output.error(printable("No case was found for " + JSON.stringify(task)));
  let failed = missing.length > 0;
  const chosen = named.length ? found.filter(({ task }) => named.includes(task)) : found;
  const warn = (line: string) => {
    output.error(printable(line));
  };
  // One overlay for every case, so all of them replay the same files.
  const files = chosen.length ? await overlay(warn) : undefined;
  for (const saved of chosen) {
    const reasons = await replayCase(server, saved, files);
    failed ||= reasons.length > 0;
    output.log(printable(`${reasons.length ? "FAIL" : "ok"} ${label(saved.task)} ${label(saved.name)}`));
    for (const reason of reasons) output.log("  " + plain(reason));
  }
  return failed ? 1 : 0;
}
