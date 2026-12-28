import { get, type RunSummary } from "../api/client.js";
import { usePoll } from "../reads/hooks.js";
import { listRefreshMs } from "../runs/use-list.js";

/** What `GET /workflows/state` holds for a workflow: its last poll and when the scheduler next ticks it. */
interface TickState {
  readonly id: string;
  readonly polledAt?: number;
  readonly error?: string;
  readonly nextAt?: number;
}

/** The newest run of a workflow, read as the first of a page of one. */
const newest = (id: string) =>
  get<{ runs: readonly RunSummary[] }>("/runs?" + new URLSearchParams({ workflow: id, limit: "1" }).toString()).then(
    page => page.runs[0] ?? null,
    () => undefined,
  );

/**
 * When each workflow next runs and the newest run each started, read again on the runs list's interval while
 * `active`: one request for the scheduler's state and one per workflow for its newest run. A newest run is `null` when
 * the workflow started none, and `undefined` until it is read or when it could not be.
 */
export function useWorkflowLive(ids: readonly string[], active: boolean) {
  const ticks = usePoll(
    () => get<{ workflows: readonly TickState[] }>("/workflows/state"),
    listRefreshMs,
    active,
    "workflow-state",
  );
  const runs = usePoll(() => Promise.all(ids.map(newest)), listRefreshMs, active, "newest:" + ids.join(","));
  return {
    nextAt: (id: string) => ticks.data?.workflows.find(each => each.id === id)?.nextAt,
    last: (id: string): RunSummary | null | undefined => runs.data?.[ids.indexOf(id)],
  };
}
