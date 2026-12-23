import { parseArgs } from "node:util";

import { ClientError, listContracts } from "./list-contracts.js";

export const listUsage = "Usage: quasit list [--server <url>]";

/** DEL, the C1 controls, among them the 8-bit CSI, and the bidirectional controls, which JSON leaves unescaped. */
const unsafe = /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Escape what a terminal could act on in foreign text, such as a tool description. Only strings hold such characters. */
const printable = (json: string) =>
  json.replace(unsafe, character => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));

/** Where `quasit serve --api-port 8081` answers, as the container image runs it. */
const defaultServer = "http://127.0.0.1:8081";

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
