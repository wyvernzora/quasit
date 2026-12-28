import { parseArgs } from "node:util";

import { replayCases } from "../cases/replay.js";
import { findCases } from "../cases/search.js";
import { checkoutOverlay } from "../checkout/overlay.js";
import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

import { defaultServer } from "./list.js";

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
    return await replayCases(values.server, {
      found: await findCases(workspace),
      named,
      output,
      overlay: warn => checkoutOverlay(values.server, workspace, warn),
    });
  } catch (error) {
    output.error(error instanceof ClientError ? printable(error.message) : "The cases could not be run");
    return 1;
  }
}
