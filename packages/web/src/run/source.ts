import type { ReadTaskSource200 } from "@quasit/api";

/** A task's files at a run's commit, as `GET /runs/<runId>/source/<task>` answers them: `task.yaml` first. */
export type SourceFiles = Pick<ReadTaskSource200, "files">;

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
