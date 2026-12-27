import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { RecentRuns } from "./recent-runs.js";
import type { TaskTab } from "./route.js";
import { TaskHeader } from "./task-header.js";
import { TaskOverview } from "./task-overview.js";
import type { TaskEntry, TaskRow } from "./tasks.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  readonly tab: TaskTab;
  /** Whether the tasks view is shown, which is when the page's lists refresh. */
  readonly active: boolean;
}

/** One task's page: its header and its tabs, the tab in view being part of the address. */
export function TaskPage({ row, tasks, tab, active }: Props) {
  const { task } = row;
  return (
    <section className="flex flex-col gap-4 p-6" aria-label={"Task " + task.name}>
      <TaskHeader task={task} />
      <Tabs value={tab}>
        <TabsList variant="line">
          <TabsTrigger value="overview">Overview</TabsTrigger>
        </TabsList>
        <TabsContent
          value="overview"
          className="flex flex-col gap-4 rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <TaskOverview task={task} tasks={tasks} starters={row.starters} callers={row.callers} />
          <RecentRuns task={task.name} active={active} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
