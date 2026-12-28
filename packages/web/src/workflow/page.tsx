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
  tab,
  busy,
  onSwitch,
  onRun,
  active,
  config,
  code,
  ...overview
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
        {workflowTabs(stats.data?.runs)}
        <WorkflowOverview workflow={workflow} {...overview} />
        {tabContents({ workflow: workflow.id, stats, active: active && tab === "runs", config, code })}
      </Tabs>
    </Page>
  );
}

/** The row of a workflow's tabs, Runs with how many ran in the last day once that is read. */
const workflowTabs = (runs: number | undefined) => (
  <PageTabs>
    <PageTab value="runs" className="gap-1.5">
      Runs
      {runs !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{runs}</span>}
    </PageTab>
    <PageTab value="config">Configuration</PageTab>
    <PageTab value="code">Code</PageTab>
  </PageTabs>
);

interface Contents {
  readonly workflow: string;
  readonly stats: ReturnType<typeof useDayStats>;
  /** Whether the Runs tab is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly config: ReactNode;
  readonly code: ReactNode;
}

const tabContents = ({ workflow, stats, active, config, code }: Contents) => (
  <>
    <TabsContent value="runs" className="flex flex-col gap-3.5">
      <WorkflowRuns workflow={workflow} stats={stats} active={active} />
    </TabsContent>
    <TabsContent value="config" className="flex flex-col gap-3.5">
      {config}
    </TabsContent>
    <TabsContent value="code" className="flex flex-col gap-3.5">
      {code}
    </TabsContent>
  </>
);
