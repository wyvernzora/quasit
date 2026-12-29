import type { RunSummary } from "@quasit/api";
import * as api from "@quasit/api";

import { via } from "../api/client.js";
import { listRuns } from "../api/runs.js";
import { usePoll } from "../reads/hooks.js";
import { listRefreshMs } from "../runs/use-list.js";

/** The newest run of a workflow, read as the first of a page of one. */
const newest = (id: string) =>
  listRuns({ workflow: id, limit: 1 }).then(
    page => page.runs[0] ?? null,
    () => undefined,
  );

/**
 * When each workflow next runs and the newest run each started, read again on the runs list's interval while
 * `active`: one request for the scheduler's state and one per workflow for its newest run. A newest run is `null` when
 * the workflow started none, and `undefined` until it is read or when it could not be.
 */
export function useWorkflowLive(ids: readonly string[], active: boolean) {
  const ticks = usePoll(() => api.readWorkflowStates({ via }), listRefreshMs, active, "workflow-state");
  const runs = usePoll(() => Promise.all(ids.map(newest)), listRefreshMs, active, "newest:" + ids.join(","));
  return {
    nextAt: (id: string) => ticks.data?.workflows.find(each => each.id === id)?.nextAt,
    last: (id: string): RunSummary | null | undefined => runs.data?.[ids.indexOf(id)],
  };
}
