export const usage = "Usage: quasit serve [--hold] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

/** The longest that a Node timer can wait, in whole seconds, less the minute that a close may take after the grace. */
const maxGraceSeconds = 2147483 - 60;

const valued = ["--grace-seconds", "--health-port", "--api-port"];

export type ServeOptions = NonNullable<ReturnType<typeof parse>>;

/** Read the `serve` arguments shown in `usage`, or undefined for a usage error. */
export function parse(args: readonly string[]) {
  const [command, ...rest] = args;
  if (command !== "serve") {
    return undefined;
  }
  const flags = readFlags(rest);
  return flags && serveOptions(flags);
}

/** Each flag given once, with its value or with "" for a bare one, or undefined for a usage error. */
function readFlags(rest: readonly string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i] ?? "";
    if (flags.has(flag)) {
      return undefined;
    }
    if (flag === "--hold") {
      flags.set(flag, "");
      continue;
    }
    const value = rest[++i];
    if (!valued.includes(flag) || value === undefined) {
      return undefined;
    }
    flags.set(flag, value);
  }
  return flags;
}

function serveOptions(flags: ReadonlyMap<string, string>) {
  const grace = flags.get("--grace-seconds") ?? "25";
  if (!/^\d+$/.test(grace) || Number(grace) > maxGraceSeconds) {
    return undefined;
  }
  const port = flags.get("--health-port");
  const apiPort = flags.get("--api-port");
  if ([port, apiPort].some(value => value !== undefined && (!/^\d+$/.test(value) || Number(value) > 65535))) {
    return undefined;
  }
  return {
    hold: flags.has("--hold"),
    graceSeconds: Number(grace),
    ...(port !== undefined && { healthPort: Number(port) }),
    ...(apiPort !== undefined && { apiPort: Number(apiPort) }),
  };
}
