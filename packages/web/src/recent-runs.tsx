import { get, type RunSummary } from "./api.js";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card.js";
import { usePoll } from "./hooks.js";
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
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Recent runs</CardTitle>
      </CardHeader>
      <CardContent>
        {runs.error !== undefined && <p className="text-sm text-destructive">{runs.error}</p>}
        {runs.data?.runs.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
        {runs.data && runs.data.runs.length > 0 && <RunTable runs={runs.data.runs} />}
      </CardContent>
    </Card>
  );
}
