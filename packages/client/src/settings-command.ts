import { parseArgs } from "node:util";

import { defaultServer } from "./list-command.js";
import { printable } from "./printable.js";
import { readSettings } from "./settings-answer.js";
import { ClientError } from "./server-request.js";

export const settingsUsage = "Usage: quasit settings export [--server <url>]";

/**
 * Handle the `settings` arguments that follow the executable's command. `export` prints the server's settings document
 * as indented JSON, which a `--settings` file accepts as it is, and resolves with 0. A failure prints one line to
 * `error`, nothing to `log`, and resolves with 1.
 */
export async function settingsCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let server: string;
  try {
    const options = { server: { type: "string", default: defaultServer } } as const;
    const parsed = parseArgs({ args: [...args], options, strict: true, allowPositionals: true });
    if (parsed.positionals.length !== 1 || parsed.positionals[0] !== "export") throw new Error("Usage");
    server = parsed.values.server;
  } catch {
    output.error(settingsUsage);
    return 1;
  }
  try {
    const { settings } = await readSettings(server);
    output.log(printable(JSON.stringify(settings, null, 2)));
    return 0;
  } catch (error) {
    output.error(error instanceof ClientError ? printable(error.message) : "The settings could not be exported");
    return 1;
  }
}
