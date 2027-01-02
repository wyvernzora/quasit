import { useState } from "react";

import type { SavedTask } from "@quasit/api/internal";

import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Page } from "../controls/page-header.js";
import { useFound } from "../draft/findings.js";
import { SaveState } from "../draft/save-state.js";
import { sessionOf } from "../draft/session.js";
import { type Route, tabHash, type TaskTab } from "../routes/hashes.js";
import { anyRun, type RunFilters } from "../runs/query.js";
import { listRefreshMs, taskRunCount, useRunList } from "../runs/use-list.js";
import type { Members } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import type { Settings } from "../settings/document.js";
import { type TaskEntry, taskRow } from "../tasks/entries.js";
import { TaskReads } from "../tasks/reads.js";
import { entryOf, type Linked, markOf } from "../tasks/saved.js";

import { TaskCases, useTaskCases } from "./cases/tab.js";
import { TaskCode } from "./code/view.js";
import { TaskContract, TaskLimits } from "./contract/panel.js";
import { TaskHeader } from "./header.js";
import { TaskOverview } from "./overview.js";
import { TaskRuns } from "./runs.js";
import { taskTabs } from "./tab-row.js";
import type { TaskView } from "./view.js";
import { workflowsOf } from "./workflow-rows.js";
import { TaskWorkflows } from "./workflows.js";

interface Props {
  readonly task: SavedTask;
  /** The tasks as the draft has them, and the live settings once they are read. */
  readonly listed: {
    readonly entries: readonly TaskEntry[];
    readonly linked: Linked;
    readonly document: Settings | undefined;
  };
  readonly published: Members | undefined;
  /** Where the address points: the tab. */
  readonly at: Route;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */
export function TaskPage({ task, listed, published, at, active }: Props) {
  const tab = shownTab(at);
  const view = useTaskView({ task, listed, published });
  const runs = usePageRuns(task.taskId, active, tab === "runs");
  const cases = useTaskCases(task.taskId);
  const started = settings.useSnapshot().value;
  const workflows = started && workflowsOf(task.taskId, started.workflows).length;
  const goTo = (next: string) => {
    location.hash = tabHash(task.taskId, next as TaskTab);
  };
  return (
    <Page label={"Task " + task.name} className={tab === "code" ? "h-full pb-0" : undefined}>
      <TaskHeader view={view} />
      <TaskReads />
      <SaveState session={view.session} />
      <Tabs value={tab} onValueChange={goTo} className={tab === "code" ? "min-h-0 flex-1 gap-3.5" : "gap-3.5"}>
        {taskTabs({ cases: cases.length, runs: runs.count, workflows })}
        <TabsContent value="overview" className="flex flex-col gap-3.5">
          <TaskOverview view={view} />
          <TaskLimits view={view} />
          <TaskContract view={view} />
        </TabsContent>
        {/* It stays mounted while another tab is in view, so that the editor keeps its place. */}
        <TabsContent value="code" forceMount className="flex min-h-0 flex-col data-[state=inactive]:hidden">
          <TaskCode view={view} shown={active && tab === "code"} />
        </TabsContent>
        <TabsContent value="test" className="flex flex-col gap-3.5">
          <TaskCases taskId={task.taskId} cases={cases} />
        </TabsContent>
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          <TaskRuns {...runs} />
        </TabsContent>
        <TabsContent value="workflows" className="flex flex-col gap-3.5">
          <TaskWorkflows view={view} active={active && tab === "workflows"} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** The tab in view: the address's, or the first for one that names none the page has. */
const shownTab = ({ tab = "overview" }: Route): TaskTab =>
  (["code", "test", "runs", "workflows"] as const).find(each => each === tab) ?? "overview";

/** The task as it is typed here, over the tasks as the draft has them. */
function useTaskView({ task, listed, published }: Pick<Props, "task" | "listed" | "published">): TaskView {
  const session = sessionOf(task);
  const state = session.useSnapshot();
  const { edits } = state;
  const faults = useFound(task.taskId, state);
  const { entries, linked, document } = listed;
  const values = edits.mine.values;
  const entry = entryOf({ ...task, ...values, tools: [...values.tools] }, linked);
  return {
    ...{ session, values, original: edits.original.values, entries, linked, faults },
    row: taskRow(entry, entries, document, []),
    mark: markOf(task, published?.tasks),
    isLiveRead: published !== undefined,
    areWorkflowsRead: document !== undefined,
  };
}

/** The task's runs: one list for the tab and its count, read on the list's interval only while the tab is shown. */
function usePageRuns(task: string, active: boolean, shown: boolean) {
  const [typed, setFilters] = useState<RunFilters>(anyRun);
  const filters = { ...typed, task };
  const list = useRunList(filters, active, shown ? listRefreshMs : 0);
  const onChange = (change: Partial<RunFilters>) => {
    setFilters({ ...filters, ...change });
  };
  return { filters, onChange, list, count: taskRunCount(list, filters, task) };
}
