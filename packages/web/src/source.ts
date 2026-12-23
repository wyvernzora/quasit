import type { RunSummary } from "./api.js";
import { ancestors, findCall } from "./failure.js";
import type { Call } from "./trace.js";

/** A task's files at a run's commit, as `GET /runs/<runId>/source/<task>` answers them: `task.yaml` first. */
export interface SourceFiles {
  readonly files: readonly { readonly name: string; readonly text: string }[];
}

/** The source of a task as loaded for a run: loading, its files, or the server's refusal as text. */
export type SourceLoad =
  { readonly loading: true } | { readonly files: SourceFiles["files"] } | { readonly error: string };

/** The sources loaded for a run, by task name: a map, so that no task name reads a property every object has. */
export type Sources = ReadonlyMap<string, SourceLoad>;

export const noSources: Sources = new Map();

/** The source loaded for a task, if one was asked for. */
export const sourceFor = (sources: Sources, task: string) => sources.get(task);

/** The sources with the load of one task kept. */
export const withSource = (sources: Sources, task: string, loaded: SourceLoad): Sources =>
  new Map(sources).set(task, loaded);

/**
 * The task whose code a call ran in: a task call's own, and for a host or connection call the nearest task above it,
 * which made the call. Undefined when no task is above it.
 */
export function sourceTask(roots: readonly Call[], call: Call): { task: string; calledFrom: boolean } | undefined {
  if (call.task) return { task: call.name, calledFrom: false };
  const above = (ancestors(roots, call.id) ?? []).map(id => findCall(roots, id));
  const caller = above.reverse().find(candidate => candidate?.task);
  return caller ? { task: caller.name, calledFrom: true } : undefined;
}

/** Why a run has no source to show, before any request: none when the server can answer for its commit. */
export function sourceBlocked(run: RunSummary): string | undefined {
  if (run.overlayDigest !== undefined)
    return "This test run ran under an overlay of changed files, which history does not keep, so no source can say what ran.";
  if (run.commit === undefined)
    return "This run pinned no commit: the server read a working tree, which may have changed since.";
  return undefined;
}

/**
 * The server's refusal of a source as the page says it. A `404` for a run with a commit and no overlay means the
 * repository no longer holds the commit, no task of that name exists at it, or the server runs without `--ref`.
 */
export function sourceRefusal(described: string) {
  const reasons =
    "the repository no longer holds the commit, no task of that name exists at it, or the server was started without --ref";
  return "The server answered " + described + (described === "not_found" ? ": " + reasons + "." : ".");
}
