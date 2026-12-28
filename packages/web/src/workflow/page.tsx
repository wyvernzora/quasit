import type { ComponentProps, ReactNode } from "react";

import { Tabs, TabsContent } from "../components/ui/tabs.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import { Page } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { type WorkflowTab, workflowHash } from "../routes/hashes.js";
import type { Problem, Workflow } from "../settings/document.js";
import type { TaskEntry } from "../tasks/entries.js";

import { useDayStats, WorkflowRuns } from "./runs.js";
import { WorkflowHeader } from "./header.js";
import { WorkflowOverview } from "./overview.js";

interface Props {
  readonly workflow: Workflow;
  /** What the server cannot run of it. */
  readonly problem: Problem | undefined;
  /** Every problem of the settings, for the connections of what its task may call. */
  readonly problems: readonly Problem[];
  readonly tasks: readonly TaskEntry[] | undefined;
  readonly contracts: ContractsAnswer | undefined;
  /** What could not be read of the tasks and the contracts, for the overview. */
  readonly failure: ComponentProps<typeof WorkflowOverview>["failure"];
  readonly tab: WorkflowTab;
  /** A write of the settings is in flight. */
  readonly busy: boolean;
  readonly onSwitch: () => void;
  readonly onRun: (workflow: Workflow) => void;
  /** Whether the page is shown, which is when its runs refresh. */
  readonly active: boolean;
  /** The other tabs' contents, each under the overview. */
  readonly config: ReactNode;
  readonly code: ReactNode;
}

/** One workflow's page: its header, its tabs, the overview under them and the tab in view, which is in the address. */
export function WorkflowPage({
  workflow,
  problem,
  problems,
  tasks,
  contracts,
  failure,
  tab,
  busy,
  onSwitch,
  onRun,
  active,
  ...tabs
}: Props) {
  const stats = useDayStats(workflow.id, active);
  return (
    <Page label={"Workflow " + workflow.name}>
      <WorkflowHeader workflow={workflow} problem={problem} busy={busy} onSwitch={onSwitch} onRun={onRun} />
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = workflowHash(workflow.id, next as WorkflowTab);
        }}
        className="gap-3.5"
      >
        <PageTabs>
          <PageTab value="runs" className="gap-1.5">
            Runs
            {stats.data && (
              <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{stats.data.runs}</span>
            )}
          </PageTab>
          <PageTab value="config">Configuration</PageTab>
          <PageTab value="code">Code</PageTab>
        </PageTabs>
        <WorkflowOverview
          workflow={workflow}
          tasks={tasks}
          contracts={contracts}
          problems={problems}
          failure={failure}
        />
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          <WorkflowRuns workflow={workflow.id} stats={stats} active={active && tab === "runs"} />
        </TabsContent>
        <TabsContent value="config" className="flex flex-col gap-3.5">
          {tabs.config}
        </TabsContent>
        <TabsContent value="code" className="flex flex-col gap-3.5">
          {tabs.code}
        </TabsContent>
      </Tabs>
    </Page>
  );
}
