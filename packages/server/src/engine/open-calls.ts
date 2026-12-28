import type { RunEvent } from "@quasit/core";

/** The calls of one run still open, each invocation's name by its ID, and the ID of its root. */
export interface OpenCalls {
  root?: string;
  readonly names: Map<string, string>;
}

export function openCall(runs: Map<string, OpenCalls>, runId: string, event: Extract<RunEvent, { type: "started" }>) {
  const run = runs.get(runId) ?? { names: new Map<string, string>() };
  runs.set(runId, run);
  if (event.parentId === undefined) {
    run.root ??= event.invocationId;
  }
  run.names.set(event.invocationId, event.name);
}

/** Forget the finished call, and the run with its root, and give its name and tokens when it used any. */
export function closeCall(runs: Map<string, OpenCalls>, runId: string, event: Extract<RunEvent, { type: "finished" }>) {
  const run = runs.get(runId);
  const name = run?.names.get(event.invocationId);
  run?.names.delete(event.invocationId);
  if (run?.root === event.invocationId) {
    runs.delete(runId);
  }
  const tokens = event.usage?.totalTokens;
  if (name === undefined || typeof tokens !== "number" || !Number.isSafeInteger(tokens) || tokens <= 0) {
    return undefined;
  }
  return { name, tokens };
}
