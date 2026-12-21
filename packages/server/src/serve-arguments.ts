import { resolve } from "node:path";

export const usage = "Usage: quasit serve --workspace <path> [--state <path>] [--grace-seconds <n>]";

/** The longest grace in whole seconds that a Node timer can wait. */
const maxGraceSeconds = 2147483;

/** Read `serve --workspace <path> [--state <path>] [--grace-seconds <n>]`, or undefined for a usage error. */
export function parse(args: readonly string[]) {
  const [command, ...rest] = args;
  if (command !== "serve" || rest.length % 2) return undefined;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const [flag, value] = [rest[i] ?? "", rest[i + 1] ?? ""];
    if (!["--workspace", "--state", "--grace-seconds"].includes(flag) || flags.has(flag)) return undefined;
    // A value that looks like a flag is a forgotten value, not a directory named "--grace-seconds".
    if (!value || value.startsWith("--")) return undefined;
    flags.set(flag, value);
  }
  const workspace = flags.get("--workspace");
  const grace = flags.get("--grace-seconds") ?? "25";
  if (!workspace || !/^\d+$/.test(grace) || Number(grace) > maxGraceSeconds) return undefined;
  return {
    workspace: resolve(workspace),
    state: resolve(flags.get("--state") ?? workspace),
    graceSeconds: Number(grace),
  };
}
