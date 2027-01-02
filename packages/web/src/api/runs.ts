import * as api from "@quasit/api";

import { via } from "./client.js";

// The generated client puts a path parameter in the URL as it is, so names are escaped here, all but `.` and `..`, which
// `encodeURIComponent` leaves for the URL to resolve.

/** The files of the task `task` at the commit the run `runId` recorded. */
export const readTaskSource = (runId: string, task: string) =>
  api.readTaskSource(encodeURIComponent(runId), task.split("/").map(encodeURIComponent).join("/"), { via });

export const readRunStats = (query: api.ReadRunStatsParams) => api.readRunStats(query, { via });
