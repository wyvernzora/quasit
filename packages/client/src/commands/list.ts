import { parseArgs } from "node:util";

import { listContracts } from "../contracts/list.js";
import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

export const listUsage = "Usage: quasit list [--server <url>]";

/** Where `quasit serve --api-port 8081` answers, as the container image runs it. */
export const defaultServer = "http://127.0.0.1:8081";

/**
 * Handle the `list` arguments that follow the executable's command: print the server's contracts as indented JSON and
 * resolve with 0, or print one line to `error` and resolve with 1, printing nothing to `log`.
 */
export async function listCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let server: string;
  try {
    const options = { server: { type: "string", default: defaultServer } } as const;
    server = parseArgs({ args: [...args], options, strict: true, allowPositionals: false }).values.server;
  } catch {
    output.error(listUsage);
    return 1;
  }
  try {
    output.log(printable(JSON.stringify(await listContracts(server), null, 2)));
    return 0;
  } catch (error) {
    output.error(error instanceof ClientError ? error.message : "The contracts could not be listed");
    return 1;
  }
}
