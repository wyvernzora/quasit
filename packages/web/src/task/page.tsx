import { useRef, useState } from "react";

import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Page } from "../controls/page-header.js";
import { codeHash, type Route, taskHash, type TaskTab } from "../routes/hashes.js";
import { anyRun, type RunFilters } from "../runs/query.js";
import { readFailure } from "../tasks/sets.js";
import type { TaskEntry, TaskRow, TasksAnswer } from "../tasks/entries.js";
import { taskRunCount, useRunList } from "../runs/use-list.js";
import type { SettingsStore } from "../settings/use-document.js";

import { TaskCode } from "./code/tab.js";
import { TaskHeader } from "./header.js";
import { pageParts } from "./parts.js";
import { TaskHistory } from "./history/tab.js";
import { TaskOverview } from "./overview.js";
import { codeTabAlone, taskTabs } from "./tab-row.js";
import { TaskRuns } from "./runs.js";
import { TaskWorkflows } from "./workflows.js";
import { taskWorkflowRows } from "./workflow-rows.js";

interface Props {
  readonly row: TaskRow;
  /** Whether the task is only a directory of the draft whose manifest could not be read, which has no tab but Code. */
  readonly unread: boolean;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** Where the address points: the tab, and the commit the History tab selects. */
  readonly at: Route;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
  readonly settings: SettingsStore;
  /** Why the tasks could not be read again, the page showing what was read before. */
  readonly error: string | undefined;
  /** Published's tasks, once they are read. */
  readonly published: TasksAnswer | undefined;
  /** How many of the draft's files are the task's, none while the draft has no changes. */
  readonly changed: number | undefined;
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */
export function TaskPage({ row, unread, tasks, commit, at, active, settings, error, published, changed }: Props) {
  const { task } = row;
  const { tab, tests, runs: polled } = pageParts(at, unread, active);
  const file = useCodeFile(at, tab);
  const runs = usePageRuns(task.name, polled);
  return (
    <Page label={"Task " + task.name} className={tab === "code" ? "h-full pb-0" : undefined}>
      <TaskHeader task={task} commit={commit} changed={changed} />
      {error !== undefined && <p className="text-bad">{readFailure(error, true)}</p>}
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = next === "code" ? codeHash(task.name, file) : taskHash(task.name) + "/" + next;
        }}
        className={tab === "code" ? "min-h-0 flex-1 gap-3.5" : "gap-3.5"}
      >
        {unread ? codeTabAlone : taskTabs(runs.count, taskWorkflowRows(settings.state.answer, task.name)?.length)}
        <TabsContent value="overview" className="flex flex-col gap-3.5">
          <TaskOverview row={row} tasks={tasks} />
        </TabsContent>
        {codeTab({ task, tasks, commit, file, settings, tests, shown: active && tab === "code" })}
        {runsTab(runs, settings)}
        <TabsContent value="workflows" className="flex flex-col gap-3.5">
          <TaskWorkflows row={row} settings={settings} active={active && tab === "workflows"} />
        </TabsContent>
        <TabsContent value="history">
          <TaskHistory
            key={task.name}
            task={task}
            published={published}
            commit={commit}
            shown={active}
            wanted={at.commit}
          />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** The file the Code tab shows, which it keeps while another tab is in view. */
function useCodeFile(at: Route, tab: TaskTab) {
  const last = useRef<string>(undefined);
  if (tab === "code") {
    last.current = at.file;
  }
  return last.current;
}

/** The task's runs: one list for the tab and its count. */
function usePageRuns(task: string, { ms, active }: ReturnType<typeof pageParts>["runs"]) {
  const [typed, setFilters] = useState<RunFilters>(anyRun);
  const filters = { ...typed, task };
  const list = useRunList(filters, active, ms);
  return { filters, setFilters, list, count: taskRunCount(list, filters, task) };
}

interface CodeTab extends Pick<Props, "tasks" | "commit" | "settings"> {
  readonly task: TaskEntry;
  readonly file: string | undefined;
  readonly tests: boolean;
  readonly shown: boolean;
}

/** The Code tab, which stays mounted while another is in view, so that the editor keeps its place. */
const codeTab = ({ settings, ...code }: CodeTab) => (
  <TabsContent value="code" forceMount className="flex min-h-0 flex-col data-[state=inactive]:hidden">
    <TaskCode {...code} problems={settings.state.answer?.problems ?? []} />
  </TabsContent>
);

function runsTab({ filters, setFilters, list }: ReturnType<typeof usePageRuns>, settings: SettingsStore) {
  const workflows = settings.state.answer?.settings.workflows ?? [];
  return (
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
  );
}
