import { resolve } from "node:path";

/** Without a workspace the server serves the tasks that are saved in its database. */
export const usage =
  "Usage: quasit serve --workspace <path> [--ref <name>] [--memory] [--settings <file>] [--overlays] [--publish] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]\n" +
  "       quasit serve [--hold] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

/** The longest that a Node timer can wait, in whole seconds, less the minute that a close may take after the grace. */
const maxGraceSeconds = 2147483 - 60;

const shared = ["--grace-seconds", "--health-port", "--api-port"];
const valued = ["--workspace", "--ref", "--settings", ...shared];
const bare = ["--memory", "--overlays", "--publish", "--hold"];

export type WorkspaceOptions = ReturnType<typeof workspaceOptions>;
export type SavedOptions = Exclude<ReturnType<typeof parse>, WorkspaceOptions | undefined>;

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
  const numbers = sharedOptions(flags);
  if (!numbers) {
    return undefined;
  }
  const workspace = flags.get("--workspace");
  if (workspace === undefined) {
    const isOwn = [...flags.keys()].every(flag => flag === "--hold" || shared.includes(flag));
    return isOwn ? { ...numbers, hold: flags.has("--hold") } : undefined;
  }
  // A server with a database keeps the settings it was given, so a file is only for one that keeps them in memory.
  const isFileRead = !flags.has("--settings") || flags.has("--memory");
  // Drafts are made on the deployed commit, which only a server that runs a commit has.
  const isCommitRun = !flags.has("--publish") || flags.has("--ref");
  const fits = isFileRead && isCommitRun && !flags.has("--hold");
  return fits ? workspaceOptions(workspace, flags, numbers) : undefined;
}

type SharedOptions = NonNullable<ReturnType<typeof sharedOptions>>;

/** The options of either kind of server. */
function sharedOptions(flags: ReadonlyMap<string, string>) {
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
    graceSeconds: Number(grace),
    ...(port !== undefined && { healthPort: Number(port) }),
    ...(apiPort !== undefined && { apiPort: Number(apiPort) }),
  };
}

function workspaceOptions(workspace: string, flags: ReadonlyMap<string, string>, numbers: SharedOptions) {
  const ref = flags.get("--ref");
  const settings = flags.get("--settings");
  return {
    workspace: resolve(workspace),
    ...numbers,
    ...(ref !== undefined && { ref }),
    ...(flags.has("--memory") && { memory: true }),
    ...(settings !== undefined && { settings: resolve(settings) }),
    ...(flags.has("--overlays") && { overlays: true }),
    ...(flags.has("--publish") && { publish: true }),
  };
}
