import * as api from "@quasit/api";

import type { RunStats } from "../runs/metrics.js";
import type { RunEvent } from "../trace/events.js";

import { type RunAnswer, type RunSummary, via } from "./client.js";

/** What `GET /runs` answers: the newest runs, and a cursor when older ones follow. */
export interface RunPage {
  readonly runs: readonly RunSummary[];
  readonly next?: string;
}

/** What a request to start a run answers: the run, or none for an answer that names none. */
export interface Started {
  readonly runId?: string;
}

/** The document lets a run leave out what started it, which each run the server starts records. */
type Originated = api.RunSummary & Pick<RunSummary, "origin">;

// The generated client puts a path parameter in the URL as it is, so names are escaped here, all but `.` and `..`, which
// `encodeURIComponent` leaves for the URL to resolve.

/** A run with its trace, each event with the members of its type, which the document leaves to the run history. */
export async function readRun(runId: string): Promise<RunAnswer> {
  type Read = Omit<api.ReadRun200, "run" | "events"> & { run: Originated; events: RunEvent[] };
  return (await api.readRun(encodeURIComponent(runId), { via })) as Read;
}

/** The files of the task `task` at the commit the run `runId` recorded. */
export const readTaskSource = (runId: string, task: string) =>
  api.readTaskSource(encodeURIComponent(runId), task.split("/").map(encodeURIComponent).join("/"), { via });

export async function listRuns(query: api.ListRunsParams): Promise<RunPage> {
  type Listed = Omit<api.ListRuns200, "runs"> & { runs: Originated[] };
  return (await api.listRuns(query, { via })) as Listed;
}

export const readRunStats = (query: api.ReadRunStatsParams): Promise<RunStats> => api.readRunStats(query, { via });

/** What starts a run. Its input and a test's answers are what a person typed or a run recorded, which the server checks. */
export type RunStart = Readonly<Omit<api.StartRunBody, "input" | "test">> & {
  readonly input?: unknown;
  readonly test?: {
    readonly live: readonly string[];
    readonly answers: Readonly<Record<string, readonly { readonly output: unknown }[]>>;
  };
};

export const startRun = (body: RunStart): Promise<Started> => api.startRun(body as api.StartRunBody, { via });

/** Tick the workflow `id` once, which starts no run when its poll returned nothing. */
export const runWorkflow = (id: string): Promise<Started> => api.runWorkflow(encodeURIComponent(id), { via });
