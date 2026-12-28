import { parseArgs } from "node:util";

import { printable } from "../json/printable.js";
import { applySettings, readSettings } from "../settings/answer.js";
import { settingsFile } from "../settings/file.js";

import { defaultServer } from "./default-server.js";
import { failureLine } from "./failure.js";

export const settingsUsage =
  "Usage: quasit settings export [--server <url>] | quasit settings apply <file> [--server <url>]";

/**
 * Handle the `settings` arguments that follow the executable's command. `export` prints the server's settings document
 * as indented JSON, which a `--settings` file accepts as it is. `apply` replaces it with the document of a file, over
 * the version the server holds, and prints the new version and the server's `problems` with it. Either resolves with 0,
 * or prints one line to `error`, nothing to `log`, and resolves with 1.
 */
export async function settingsCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  const flags = parseSettingsFlags(args);
  if (flags === undefined) {
    output.error(settingsUsage);
    return 1;
  }
  const { server, file } = flags;
  try {
    // The file is read before any request, so one that cannot be used sends nothing.
    const answer =
      file === undefined
        ? (await readSettings(server)).settings
        : await applySettings(server, await settingsFile(file));
    output.log(printable(JSON.stringify(answer, null, 2)));
    return 0;
  } catch (error) {
    const failed = file === undefined ? "The settings could not be exported" : "The settings could not be applied";
    output.error(failureLine(error, failed));
    return 1;
  }
}

function parseSettingsFlags(args: readonly string[]): { server: string; file: string | undefined } | undefined {
  try {
    const options = { server: { type: "string", default: defaultServer } } as const;
    const parsed = parseArgs({ args: [...args], options, strict: true, allowPositionals: true });
    const [action, ...rest] = parsed.positionals;
    let file: string | undefined;
    if (action === "apply" && rest.length === 1) {
      file = rest[0];
    } else if (action !== "export" || rest.length > 0) {
      return undefined;
    }
    return { server: parsed.values.server, file };
  } catch {
    return undefined;
  }
}
