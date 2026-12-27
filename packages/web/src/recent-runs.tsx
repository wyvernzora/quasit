import { get, type RunSummary } from "./api.js";
import { usePoll } from "./hooks.js";
import { Panel, PanelTitle } from "./panel.js";
import { RunTable } from "./run-table.js";

interface Props {
  readonly task: string;
  /** Whether the overview is shown, which is when the runs refresh. */
  readonly active: boolean;
}

/** The task's ten newest runs, refreshed as often as the runs list. */
export function RecentRuns({ task, active }: Props) {
  const path = "/runs?" + new URLSearchParams({ limit: "10", task }).toString();
  const runs = usePoll(() => get<{ runs: RunSummary[] }>(path), 3000, active, path);
  return (
    <Panel role="region" aria-labelledby="recent-runs-title">
      <PanelTitle id="recent-runs-title">Recent runs</PanelTitle>
      {runs.error !== undefined && <p className="text-bad">{runs.error}</p>}
      {runs.data?.runs.length === 0 && <p className="text-muted-foreground">No runs yet.</p>}
      {runs.data && runs.data.runs.length > 0 && <RunTable runs={runs.data.runs} />}
    </Panel>
  );
}
