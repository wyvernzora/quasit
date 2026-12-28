import { useState } from "react";

import { Tabs, TabsContent } from "./components/ui/tabs.js";
import { Page } from "./page-header.js";
import { PageTab, PageTabs } from "./page-tabs.js";
import { type TaskTab, taskHash } from "./route.js";
import { anyRun, type RunFilters } from "./run-query.js";
import { TaskCode } from "./task-code.js";
import { TaskHeader } from "./task-header.js";
import { TaskHistory } from "./task-history.js";
import { TaskOverview } from "./task-overview.js";
import { TaskRuns } from "./task-runs.js";
import { readFailure } from "./task-sets.js";
import { TaskWorkflows } from "./task-workflows.js";
import { taskWorkflowRows } from "./task-workflow-rows.js";
import type { TaskEntry, TaskRow } from "./tasks.js";
import { listRefreshMs, taskRunCount, useRunList } from "./use-run-list.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  readonly tab: TaskTab;
  /** The commit the History tab selects, when the address names one. */
  readonly selected: string | undefined;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
  readonly settings: SettingsStore;
  /** Why the tasks could not be read again, the page showing what was read before. */
  readonly error: string | undefined;
  /** How many of the draft's files are the task's, none while the draft has no changes. */
  readonly changed: number | undefined;
}

/** A tab's count in its grey pill, when there is one. */
function TabCount({ count }: { readonly count: number | undefined }) {
  return (
    count !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{count}</span>
  );
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */

export function TaskPage({ row, tasks, commit, tab, selected, active, settings, error, changed }: Props) {
  const { task } = row;
  const workflows = settings.state.answer?.settings.workflows ?? [];
  const problems = settings.state.answer?.problems ?? [];
  const [filters, setFilters] = useState<RunFilters>({ ...anyRun, task: task.name });
  // One list serves the tab and its count: read on its interval while the tab is shown, and once on Overview.
  const list = useRunList(filters, active, tab === "runs" ? listRefreshMs : 0);
  const runs = taskRunCount(list, filters, task.name);
  return (
    <Page label={"Task " + task.name} className={tab === "code" ? "h-full pb-0" : undefined}>
      <TaskHeader task={task} commit={commit} changed={changed} />
      {error !== undefined && <p className="text-bad">{readFailure(error, true)}</p>}
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = taskHash(task.name) + "/" + next;
        }}
        className={tab === "code" ? "min-h-0 flex-1 gap-3.5" : "gap-3.5"}
      >
        <PageTabs>
          <PageTab value="overview">Overview</PageTab>
          <PageTab value="code">Code</PageTab>
          <PageTab value="runs" className="gap-1.5">
            Runs
            <TabCount count={runs} />
          </PageTab>
          <PageTab value="workflows" className="gap-1.5">
            Workflows
            <TabCount count={taskWorkflowRows(settings.state.answer, task.name)?.length} />
          </PageTab>
          <PageTab value="history">History</PageTab>
        </PageTabs>
        <TabsContent value="overview" className="flex flex-col gap-3.5">
          <TaskOverview row={row} tasks={tasks} />
        </TabsContent>
        <TabsContent value="code" forceMount className="flex min-h-0 flex-col data-[state=inactive]:hidden">
          <TaskCode task={task} tasks={tasks} commit={commit} shown={active && tab === "code"} problems={problems} />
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
        <TabsContent value="workflows" className="flex flex-col gap-3.5">
          <TaskWorkflows row={row} settings={settings} active={active && tab === "workflows"} />
        </TabsContent>
        <TabsContent value="history">
          <TaskHistory task={task} commit={commit} shown={active} wanted={selected} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
