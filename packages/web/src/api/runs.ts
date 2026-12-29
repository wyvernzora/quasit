import * as api from "@quasit/api";

import { via } from "./client.js";

// The generated client puts a path parameter in the URL as it is, so names are escaped here, all but `.` and `..`, which
// `encodeURIComponent` leaves for the URL to resolve.

/** A run with its trace. */
export const readRun = (runId: string) => api.readRun(encodeURIComponent(runId), { via });

/** The files of the task `task` at the commit the run `runId` recorded. */
export const readTaskSource = (runId: string, task: string) =>
  api.readTaskSource(encodeURIComponent(runId), task.split("/").map(encodeURIComponent).join("/"), { via });

export const listRuns = (query: api.ListRunsParams) => api.listRuns(query, { via });

export const readRunStats = (query: api.ReadRunStatsParams) => api.readRunStats(query, { via });

export const startRun = (body: api.StartRunBody) => api.startRun(body, { via });

/** Tick the workflow `id` once, which starts no run when its poll returned nothing. */
export const runWorkflow = (id: string) => api.runWorkflow(encodeURIComponent(id), { via });
