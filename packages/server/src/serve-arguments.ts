import { resolve } from "node:path";

export const usage =
  "Usage: quasit serve --workspace <path> [--state <path>] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

/** The longest grace in whole seconds that a Node timer can wait. */
const maxGraceSeconds = 2147483;

/** Read the `serve` arguments shown in `usage`, or undefined for a usage error. */
export function parse(args: readonly string[]) {
  const [command, ...rest] = args;
  if (command !== "serve" || rest.length % 2) return undefined;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const [flag, value] = [rest[i] ?? "", rest[i + 1] ?? ""];
    if (!["--workspace", "--state", "--grace-seconds", "--health-port", "--api-port"].includes(flag) || flags.has(flag))
      return undefined;
    // A value that looks like a flag is a forgotten value, not a directory named "--grace-seconds".
    if (!value || value.startsWith("--")) return undefined;
    flags.set(flag, value);
  }
  const workspace = flags.get("--workspace");
  const grace = flags.get("--grace-seconds") ?? "25";
  if (!workspace || !/^\d+$/.test(grace) || Number(grace) > maxGraceSeconds) return undefined;
  const [port, apiPort] = [flags.get("--health-port"), flags.get("--api-port")];
  if ([port, apiPort].some(value => value !== undefined && (!/^\d+$/.test(value) || Number(value) > 65535)))
    return undefined;
  return {
    workspace: resolve(workspace),
    state: resolve(flags.get("--state") ?? workspace),
    graceSeconds: Number(grace),
    ...(port !== undefined && { healthPort: Number(port) }),
    ...(apiPort !== undefined && { apiPort: Number(apiPort) }),
  };
}
