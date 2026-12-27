import { useState } from "react";

import { Tabs, TabsContent } from "./components/ui/tabs.js";
import { Page } from "./page-header.js";
import { PageTab, PageTabs } from "./page-tabs.js";
import { type TaskTab, taskHash } from "./route.js";
import { anyRun, type RunFilters } from "./run-query.js";
import { TaskHeader } from "./task-header.js";
import { TaskOverview } from "./task-overview.js";
import { TaskRuns } from "./task-runs.js";
import type { TaskEntry, TaskRow } from "./tasks.js";
import { listRefreshMs, taskRunCount, useRunList } from "./use-run-list.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  readonly tab: TaskTab;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */
export function TaskPage({ row, tasks, commit, tab, active, workflows }: Props) {
  const { task } = row;
  const [filters, setFilters] = useState<RunFilters>({ ...anyRun, task: task.name });
  // One list serves the tab and its count: read on its interval while the tab is shown, and once on Overview.
  const list = useRunList(filters, active, tab === "runs" ? listRefreshMs : 0);
  const runs = taskRunCount(list, filters, task.name);
  return (
    <Page label={"Task " + task.name}>
      <TaskHeader task={task} commit={commit} />
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = taskHash(task.name) + "/" + next;
        }}
        className="gap-3.5"
      >
        <PageTabs>
          <PageTab value="overview">Overview</PageTab>
          <PageTab value="runs" className="gap-1.5">
            Runs
            {runs !== undefined && (
              <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{runs}</span>
            )}
          </PageTab>
        </PageTabs>
        <TabsContent value="overview" className="flex flex-col gap-3.5">
          <TaskOverview task={task} tasks={tasks} starters={row.starters} callers={row.callers} />
        </TabsContent>
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          <TaskRuns
            filters={filters}
            onChange={change => {
              setFilters({ ...filters, ...change });
            }}
            list={list}
            workflows={workflows}
          />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
