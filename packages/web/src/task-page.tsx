import { Tabs, TabsContent } from "./components/ui/tabs.js";
import { Page } from "./page-header.js";
import { PageTab, PageTabs } from "./page-tabs.js";
import { RecentRuns } from "./recent-runs.js";
import type { TaskTab } from "./route.js";
import { TaskHeader } from "./task-header.js";
import { TaskOverview } from "./task-overview.js";
import type { TaskEntry, TaskRow } from "./tasks.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  readonly tab: TaskTab;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */
export function TaskPage({ row, tasks, commit, tab, active }: Props) {
  const { task } = row;
  return (
    <Page label={"Task " + task.name}>
      <TaskHeader task={task} commit={commit} />
      <Tabs value={tab} className="gap-3.5">
        <PageTabs>
          <PageTab value="overview">Overview</PageTab>
        </PageTabs>
        <TabsContent value="overview" className="flex flex-col gap-3.5">
          <TaskOverview task={task} tasks={tasks} starters={row.starters} callers={row.callers} />
          <RecentRuns task={task.name} active={active} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
