import type { JsonObject, RunError } from "@quasit/core";

import { maxInputBytes, readStdin } from "./read-stdin.js";
import { workspaceEngine, type WorkspaceHost } from "./workspace-engine.js";

const usage = "Usage: quasit run <task> [<json> | -] [--chat]";

export interface RunHost extends WorkspaceHost {
  /** Read when the input argument is `-`, up to 1 MiB. `signal` also ends the read. */
  readonly stdin: NodeJS.ReadableStream;
  readonly signal?: AbortSignal;
  readonly output?: Pick<Console, "log" | "error">;
}

async function readInput(argument: string | undefined, host: RunHost) {
  let source = argument ?? "{}";
  if (argument === "-") {
    const read = await readStdin(host.stdin, host.signal);
    if (read === undefined) return `Input exceeds ${String(maxInputBytes)} bytes`;
    source = read;
  }
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return "Input is not valid JSON";
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return "Input must be a JSON object";
  return value as JsonObject;
}

/** Handle `run <task> [<json> | -] [--chat]` after the executable. Returns the exit status. */
export async function runCommand(args: readonly string[], host: RunHost): Promise<number> {
  const { log, error } = host.output ?? console;
  const [command, task, ...rest] = args;
  const captureConversation = rest.at(-1) === "--chat";
  if (captureConversation) rest.pop();
  if (command !== "run" || !task || rest.length > 1) {
    error(usage);
    return 2;
  }
  let input;
  try {
    input = await readInput(rest[0], host);
  } catch (failure) {
    if (!host.signal?.aborted) throw failure;
    error("Cancelled while reading input");
    return 1;
  }
  if (typeof input === "string") {
    error(input);
    return 2;
  }
  let opened;
  try {
    opened = await workspaceEngine(host, task, { captureConversation });
  } catch (failure) {
    error(failure instanceof Error ? failure.message : "Run unavailable");
    return 1;
  }
  try {
    const result = await opened.engine.invoke(task, input, { ...(host.signal && { signal: host.signal }) });
    log(JSON.stringify(result));
    return 0;
  } catch (failure) {
    const { code, runId, historyIncomplete } = failure as RunError;
    error(JSON.stringify({ code, runId, historyIncomplete }));
    return 1;
  } finally {
    await opened.close();
  }
}
