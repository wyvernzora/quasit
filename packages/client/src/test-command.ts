import { parseArgs } from "node:util";

import { findCases } from "./case-search.js";
import { replayCase } from "./case-verdict.js";
import { checkoutOverlay } from "./checkout-overlay.js";
import { defaultServer } from "./list-command.js";
import { printable } from "./printable.js";
import { ClientError } from "./server-request.js";

/** A name from the checkout as it is, or JSON-quoted when it holds a character JSON escapes, such as a control. */
const label = (name: string) => (JSON.stringify(name).slice(1, -1) === name ? name : JSON.stringify(name));

/** A reason as a line, with each control below space escaped too: a path from the checkout may hold one. */
const plain = (reason: string) =>
  printable(reason.replace(/[^ -\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));

export const testUsage = "Usage: quasit test [<task>...] [--server <url>] [--workspace <dir>]";

/**
 * Handle the `test` arguments that follow the executable's command: replay every case of the workspace, or of the
 * tasks named, one after another, printing one line per case, `ok` or `FAIL` with its task and name, and the reasons
 * of a failure below it. Resolves with 1 when a case failed or a task named has none, and with 0 otherwise.
 */
export async function testCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let values: { server: string; workspace?: string };
  let named: string[];
  try {
    const options = { server: { type: "string", default: defaultServer }, workspace: { type: "string" } } as const;
    ({ values, positionals: named } = parseArgs({ args: [...args], options, strict: true, allowPositionals: true }));
  } catch {
    output.error(testUsage);
    return 1;
  }
  try {
    const workspace = values.workspace ?? process.cwd();
    const found = await findCases(workspace);
    if (!named.length && !found.length) {
      output.log("No case was found under tasks/ or workflows/");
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
    const overlay = chosen.length ? await checkoutOverlay(values.server, workspace, warn) : undefined;
    for (const saved of chosen) {
      const reasons = await replayCase(values.server, saved, overlay);
      failed ||= reasons.length > 0;
      output.log(printable(`${reasons.length ? "FAIL" : "ok"} ${label(saved.task)} ${label(saved.name)}`));
      for (const reason of reasons) output.log("  " + plain(reason));
    }
    return failed ? 1 : 0;
  } catch (error) {
    output.error(error instanceof ClientError ? printable(error.message) : "The cases could not be run");
    return 1;
  }
}
