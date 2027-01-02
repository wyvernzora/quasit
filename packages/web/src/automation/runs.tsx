import { readSavedRunStats } from "@quasit/api/internal";

import { via } from "../api/client.js";
import { usePoll } from "../reads/hooks.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { RunChart } from "../runs/chart-view.js";
import { RunListSection } from "../runs/list-section.js";
import { anyRun } from "../runs/query.js";
import { listRefreshMs, useRunList } from "../runs/use-list.js";
import { newestRun } from "../automations/live/newest.js";
import { daySum } from "../automations/words.js";

/**
 * The figures of an automation's runs over the last 24 hours, or why they could not be read, read again while `active`.
 */
export function useDayStats(automation: string, active: boolean) {
  return usePoll(() => readSavedRunStats({ automation, window: "24h" }, { via }), listRefreshMs, active, automation);
}

/** When the automation's newest failed run started, read, and read again while `active`, only when the day had one. */
function useLoneFailure(automation: string, lone: boolean, active: boolean) {
  const load = () => (lone ? newestRun({ automation, status: "failed" }) : Promise.resolve(null));
  const newest = usePoll(load, listRefreshMs, active && lone, lone ? automation : "");
  return newest.data?.startedAt;
}

const none = {
  title: "No runs yet",
  text: "Its runs appear here once its trigger starts its task, or once it is run by hand.",
};

interface Props {
  readonly automation: string;
  readonly stats: ReturnType<typeof useDayStats>;
  /** Whether the tab is shown, which is when the runs refresh. */
  readonly active: boolean;
}

/**
 * An automation's Runs tab: its runs of the last 24 hours per hour, or why they could not be read, then its runs,
 * newest first.
 */
export function AutomationRuns({ automation, stats: { data: stats, error, reload }, active }: Props) {
  const failed = stats?.byStatus.failed ?? 0;
  const failedAt = useLoneFailure(automation, failed === 1, active);
  const list = useRunList({ ...anyRun, automation }, active);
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
      <RunListSection list={list} none={none} />
    </>
  );
}
