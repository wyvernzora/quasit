import type { ReactNode } from "react";

import { Tabs, TabsContent } from "./components/ui/tabs.js";
import type { ContractsAnswer } from "./may-call.js";
import { Page } from "./page-header.js";
import { PageTab, PageTabs } from "./page-tabs.js";
import { type WorkflowTab, workflowHash } from "./route.js";
import type { Problem, Workflow } from "./settings.js";
import type { TaskEntry } from "./tasks.js";
import { WorkflowHeader } from "./workflow-header.js";
import { WorkflowOverview } from "./workflow-overview.js";

interface Props {
  readonly workflow: Workflow;
  /** What the server cannot run of it. */
  readonly problem: Problem | undefined;
  /** Every problem of the settings, for the connections of what its task may call. */
  readonly problems: readonly Problem[];
  readonly tasks: readonly TaskEntry[] | undefined;
  readonly contracts: ContractsAnswer | undefined;
  readonly tab: WorkflowTab;
  /** A write of the settings is in flight. */
  readonly busy: boolean;
  readonly onSwitch: () => void;
  readonly onRun: (workflow: Workflow) => void;
  /** The tabs' contents, each under the overview. */
  readonly runs: ReactNode;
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
  tab,
  busy,
  onSwitch,
  onRun,
  ...tabs
}: Props) {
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
          <PageTab value="runs">Runs</PageTab>
          <PageTab value="config">Configuration</PageTab>
          <PageTab value="code">Code</PageTab>
        </PageTabs>
        <WorkflowOverview workflow={workflow} tasks={tasks} contracts={contracts} problems={problems} />
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          {tabs.runs}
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
