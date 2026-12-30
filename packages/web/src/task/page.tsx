import { type ComponentProps, useEffect, useRef, useState } from "react";

import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Page } from "../controls/page-header.js";
import { codeHash, type Route, taskHash, type TaskTab } from "../routes/hashes.js";
import { anyRun, type RunFilters } from "../runs/query.js";
import { readFailure } from "../tasks/sets.js";
import { isUnloaded, type TaskEntry, type TaskRow, type TasksAnswer } from "../tasks/entries.js";
import { taskRunCount, useRunList } from "../runs/use-list.js";
import type { SettingsStore } from "../settings/use-document.js";

import { CasesNote, TaskCases } from "./cases/tab.js";
import { useTaskCases } from "./cases/use-cases.js";
import { TaskCode } from "./code/tab.js";
import { boundBy, useDraftedGrants } from "./drafted-grants.js";
import { TaskHeader } from "./header.js";
import { pageParts } from "./parts.js";
import { TaskHistory } from "./history/tab.js";
import { TaskContract } from "./contract/panel.js";
import { TaskLimits } from "./limits/panel.js";
import { useManifestFile } from "./manifest/file.js";
import { TaskOverview } from "./overview.js";
import { type TaskReads, useTaskReads } from "./reads.js";
import { taskTabs, unloadedTabs } from "./tab-row.js";
import { TaskRuns } from "./runs.js";
import { TaskWorkflows } from "./workflows.js";
import { taskWorkflowRows } from "./workflow-rows.js";

interface Props {
  readonly row: TaskRow;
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
export function TaskPage(props: Props) {
  const { row, tasks, commit, at, active, settings, published } = props;
  const { task } = row;
  const unloaded = isUnloaded(task);
  const last = useRef<TaskTab>(undefined);
  const { tab, runs: polled, address } = pageParts(at, { unloaded, last: last.current }, active);
  last.current = tab;
  useReplacedAddress(address);
  const file = useCodeFile(at, tab);
  const runs = usePageRuns(task.name, polled);
  const reads = useTaskReads({ task, commit, overview: active && tab === "overview", code: active && tab === "code" });
  const cases = useTaskCases(task, commit, tab === "test");
  const workflows = taskWorkflowRows(settings.state.answer, task.name)?.length;
  const goTo = (next: string) => {
    location.hash = next === "code" ? codeHash(task.name, file) : taskHash(task.name) + "/" + next;
  };
  return (
    <Page label={"Task " + task.name} className={tab === "code" ? "h-full pb-0" : undefined}>
      {pageTop(props, tab)}
      <Tabs value={tab} onValueChange={goTo} className={tab === "code" ? "min-h-0 flex-1 gap-3.5" : "gap-3.5"}>
        {unloaded ? unloadedTabs : taskTabs({ cases: cases.list?.length, runs: runs.count, workflows })}
        {overviewTab(props, reads)}
        {codeTab({ task, tasks, commit, file, settings, shown: active && tab === "code", reads })}
        <TabsContent value="test" className="flex flex-col gap-3.5">
          <TaskCases {...{ task, commit, cases }} />
        </TabsContent>
        {runsTab(runs, settings)}
        <TabsContent value="workflows" className="flex flex-col gap-3.5">
          <TaskWorkflows row={row} tasks={tasks} settings={settings} active={active && tab === "workflows"} />
        </TabsContent>
        <TabsContent value="history">
          <TaskHistory task={task} published={published} commit={commit} shown={active} wanted={at.commit} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** Replace the address with `address`, when the page's names no tab and has to. */
function useReplacedAddress(address: string | undefined) {
  useEffect(() => {
    if (address !== undefined) {
      location.replace(address);
    }
  }, [address]);
}

/** The Overview tab: what starts the task and what it may call, then the parts of its `task.yaml`. */
const overviewTab = (page: Props, reads: TaskReads) => (
  <TabsContent value="overview" className="flex flex-col gap-3.5">
    <DraftedOverview page={page} reads={reads} />
  </TabsContent>
);

/** The Overview tab's contents, by the grants the draft makes rather than those the list of tasks has yet. */
function DraftedOverview({ page: listed, reads }: OverviewProps) {
  const page = { ...listed, ...useDraftedGrants(listed) };
  const { path } = page.row.task;
  return path === undefined ? (
    overview({ page, reads, file: undefined })
  ) : (
    <ManifestOverview page={page} reads={reads} path={path} />
  );
}

interface OverviewProps {
  readonly page: Props;
  readonly reads: TaskReads;
}

const overview = ({
  page: { row, tasks, commit, changed, settings },
  reads,
  file,
}: OverviewProps & Pick<ComponentProps<typeof TaskOverview>, "file">) => (
  <TaskOverview {...{ row, tasks, commit, changed, reads, file }} problems={settings.state.answer?.problems ?? []} />
);

/**
 * The overview over the panels that show parts of the `task.yaml` of the task in the directory `path`. On a server that
 * keeps a draft each changes its part there.
 */
function ManifestOverview({ path, page, reads }: OverviewProps & { readonly path: string }) {
  const { commit, settings } = page;
  const file = useManifestFile(path + "/task.yaml", commit);
  const task = boundBy(page.row.task, "text" in file ? file.text : undefined);
  const row = { ...page.row, task };
  const tasks = page.tasks.map(each => (each.name === task.name ? task : each));
  return (
    <>
      {overview({ page: { ...page, row, tasks }, reads, file })}
      <TaskLimits task={row.task.name} file={file} ceilings={settings.state.answer?.settings.server.limits} />
      <TaskContract row={row} file={file} commit={commit} />
    </>
  );
}

/** What stands over the tabs: the header, why the tasks could not be read again, and the Test tab's note. */
const pageTop = ({ row: { task }, commit, changed, error }: Props, tab: TaskTab) => (
  <>
    <TaskHeader task={task} commit={commit} changed={changed} />
    {error !== undefined && <p className="text-bad">{readFailure(error, true)}</p>}
    {tab === "test" && task.path !== undefined && <CasesNote commit={commit} />}
  </>
);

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
  readonly shown: boolean;
  readonly reads: TaskReads;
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
