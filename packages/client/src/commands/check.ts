import { parseArgs } from "node:util";

import { checkWorkspace } from "../check/answer.js";
import { checkoutOverlay } from "../checkout/overlay.js";
import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";
import { writeTypes } from "../check/types.js";

import { defaultServer } from "./list.js";

export const checkUsage = "Usage: quasit check [--server <url>] [--workspace <dir>] [--types <dir>]";

/**
 * Handle the `check` arguments that follow the executable's command: ask the server to check its workspace, write the
 * generated declarations into the checkout at `--types` when given, and print the answer without them or its
 * `references`, which serve tools rather than a reader, as indented JSON. Resolves with 0 when the workspace is clean,
 * granted tools it never names included, and 1 when it is not, or prints one line to `error`, nothing to `log`, and
 * resolves with 1.
 */
export async function checkCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let values: { server: string; workspace?: string; types?: string };
  try {
    const options = {
      server: { type: "string", default: defaultServer },
      workspace: { type: "string" },
      types: { type: "string" },
    } as const;
    values = parseArgs({ args: [...args], options, strict: true, allowPositionals: false }).values;
  } catch {
    output.error(checkUsage);
    return 1;
  }
  try {
    const overlay = await checkoutOverlay(values.server, values.workspace ?? process.cwd(), line => {
      output.error(printable(line));
    });
    const { types, ...answer } = await checkWorkspace(values.server, undefined, overlay);
    // A workspace that does not load reports no types, and its generated files are kept until it loads again.
    if (values.types !== undefined) await writeTypes(values.types, types, answer.ok || Object.keys(types).length > 0);
    output.log(printable(JSON.stringify({ ...answer, references: undefined }, null, 2)));
    return answer.ok ? 0 : 1;
  } catch (error) {
    output.error(error instanceof ClientError ? printable(error.message) : "The workspace could not be checked");
    return 1;
  }
}
