import { listRuns, readRunStats } from "../api/runs.js";
import { usePoll } from "../reads/hooks.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { RunChart } from "../runs/chart-view.js";
import { RunListSection } from "../runs/list-section.js";
import { anyRun, queryKey, statsQuery } from "../runs/query.js";
import { listRefreshMs, useRunList } from "../runs/use-list.js";
import { daySum } from "../workflows/words.js";

/** The figures of a workflow's runs over the last 24 hours, or why they could not be read, read again while `active`. */
export function useDayStats(workflow: string, active: boolean) {
  const query = statsQuery({ ...anyRun, workflow }, "24h");
  return usePoll(() => readRunStats(query), listRefreshMs, active, queryKey(query));
}

export type DayStats = ReturnType<typeof useDayStats>;

/** When the workflow's newest failed run started, read, and read again while `active`, only when the day had one. */
function useLoneFailure(workflow: string, lone: boolean, active: boolean) {
  const query = { workflow, status: "failed", limit: 1 } as const;
  const load = () => (lone ? listRuns(query) : Promise.resolve({ runs: [] }));
  const newest = usePoll(load, listRefreshMs, active && lone, lone ? queryKey(query) : "");
  return lone ? newest.data?.runs[0]?.startedAt : undefined;
}

const none = {
  title: "No runs yet",
  text: "Its runs appear here once its trigger starts its task, or once it is run by hand.",
};

interface Props {
  readonly workflow: string;
  readonly stats: DayStats;
  /** Whether the tab is shown, which is when the runs refresh. */
  readonly active: boolean;
}

/**
 * A workflow's Runs tab: its runs of the last 24 hours per hour, or why they could not be read, then its runs, newest
 * first.
 */
export function WorkflowRuns({ workflow, stats: { data: stats, error, reload }, active }: Props) {
  const failed = stats?.byStatus.failed ?? 0;
  const failedAt = useLoneFailure(workflow, failed === 1, active);
  const list = useRunList({ ...anyRun, workflow }, active);
  return (
    <>
      <Panel role="region" aria-labelledby="day-title" className="gap-3.5">
        <PanelTitle id="day-title">Last 24 hours</PanelTitle>
        {stats === undefined ? (
          error === undefined ? (
            <p className="text-ink-2">Loading run counts from the server…</p>
          ) : (
            <ReadFailure what="The run counts" error={error} onRetry={reload} />
          )
        ) : (
          <RunChart
            slices={stats.slices}
            period="24h"
            height={80}
            sum={daySum(stats.runs, failed, failedAt)}
            byStatus={stats.byStatus}
          />
        )}
      </Panel>
      <RunListSection
        runs={list.runs}
        error={list.error}
        more={list.next !== undefined}
        onMore={list.more}
        none={none}
      />
    </>
  );
}
