import { resolve } from "node:path";

export const usage =
  "Usage: quasit serve --workspace <path> [--ref <name>] [--memory] [--settings <file>] [--overlays] [--save] [--publish] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

/** The longest grace in whole seconds that a Node timer can wait. */
const maxGraceSeconds = 2147483;

const valued = ["--workspace", "--ref", "--settings", "--grace-seconds", "--health-port", "--api-port"];
const bare = ["--memory", "--overlays", "--save", "--publish"];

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
    if (bare.includes(flag)) {
      flags.set(flag, "");
      continue;
    }
    const value = rest[++i] ?? "";
    // A value that looks like a flag is a forgotten value, not a directory named "--grace-seconds".
    if (!valued.includes(flag) || !value || value.startsWith("--")) {
      return undefined;
    }
    flags.set(flag, value);
  }
  return flags;
}

function serveOptions(flags: ReadonlyMap<string, string>) {
  const workspace = flags.get("--workspace");
  const ref = flags.get("--ref");
  const settings = flags.get("--settings");
  // A server with a database keeps the settings it was given, so a file is only for one that keeps them in memory.
  if (settings !== undefined && !flags.has("--memory")) {
    return undefined;
  }
  // Drafts are made on the deployed commit, which only a server that runs a commit has.
  if (flags.has("--publish") && ref === undefined) {
    return undefined;
  }
  const grace = flags.get("--grace-seconds") ?? "25";
  if (!workspace || !/^\d+$/.test(grace) || Number(grace) > maxGraceSeconds) {
    return undefined;
  }
  const port = flags.get("--health-port");
  const apiPort = flags.get("--api-port");
  if ([port, apiPort].some(value => value !== undefined && (!/^\d+$/.test(value) || Number(value) > 65535))) {
    return undefined;
  }
  return optionsOf(flags, { workspace, grace, ref, settings, port, apiPort });
}

interface FlagValues {
  readonly workspace: string;
  readonly grace: string;
  readonly ref: string | undefined;
  readonly settings: string | undefined;
  readonly port: string | undefined;
  readonly apiPort: string | undefined;
}

function optionsOf(flags: ReadonlyMap<string, string>, { workspace, grace, ref, settings, port, apiPort }: FlagValues) {
  return {
    workspace: resolve(workspace),
    graceSeconds: Number(grace),
    ...(ref !== undefined && { ref }),
    ...(flags.has("--memory") && { memory: true }),
    ...(settings !== undefined && { settings: resolve(settings) }),
    ...(flags.has("--overlays") && { overlays: true }),
    ...(flags.has("--save") && { save: true }),
    ...(flags.has("--publish") && { publish: true }),
    ...(port !== undefined && { healthPort: Number(port) }),
    ...(apiPort !== undefined && { apiPort: Number(apiPort) }),
  };
}
