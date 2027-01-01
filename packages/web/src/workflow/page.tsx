import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Page } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { type WorkflowTab, workflowHash } from "../routes/hashes.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import type { LiveTasks, LiveWorkflow } from "../workflows/live/entries.js";

import { WorkflowCode } from "./code-tab.js";
import { formOf, type WorkflowForm } from "./config/form.js";
import { WorkflowConfig } from "./config/tab.js";
import { draftHolder, useHeldDraft } from "./config/use-draft.js";
import { WorkflowHeader } from "./header.js";
import { useDayStats, WorkflowRuns } from "./runs.js";

interface Props {
  readonly workflow: LiveWorkflow;
  readonly workflows: readonly LiveWorkflow[];
  readonly tab: WorkflowTab;
  /** Whether the page is shown, which is when its runs refresh. */
  readonly active: boolean;
}

/** One workflow's page: its header, its tabs and the tab in view, which is in the address. */
export function WorkflowPage({ workflow, workflows, tab, active }: Props) {
  const { workflowId, name } = workflow;
  const stats = useDayStats(workflowId, active);
  const { value, error } = live.useSnapshot();
  const retry = () => void live.refresh();
  const { error: unread } = settings.useSnapshot();
  return (
    <Page label={"Workflow " + name}>
      <WorkflowHeader workflow={workflow} />
      {unread !== undefined && (
        <ReadFailure what="The settings" error={unread} onRetry={() => void settings.refresh()} />
      )}
      {value && error !== undefined && <ReadFailure what="The tasks" error={error} onRetry={retry} />}
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = workflowHash(workflowId, next as WorkflowTab);
        }}
        className="gap-3.5"
      >
        {workflowTabs(stats.data?.runs)}
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          <WorkflowRuns workflow={workflowId} stats={stats} active={active && tab === "runs"} />
        </TabsContent>
        {!value && tab !== "runs" && <Reading what="The tasks" error={error} onRetry={retry} />}
        <TabsContent value="config" className="flex flex-col gap-3.5">
          {value && <SavedConfig workflow={workflow} tasks={value.tasks} />}
        </TabsContent>
        <TabsContent value="code" className="flex flex-col gap-3.5">
          {value && <WorkflowCode workflow={workflow} workflows={workflows} task={value.tasks.get(workflow.taskId)} />}
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** The form typed in and not saved, held here so that it outlives its tab and its page. */
export const typedForm = draftHolder<WorkflowForm>();

/** The form of a workflow that is live, as it was left or else as the workflow is. */
function SavedConfig({ workflow, tasks }: { readonly workflow: LiveWorkflow; readonly tasks: LiveTasks }) {
  const asStored = formOf(workflow);
  const [form = asStored, onForm, onSaved] = useHeldDraft(typedForm, workflow.workflowId, asStored);
  return <WorkflowConfig stored={workflow} {...{ form, onForm, onSaved, tasks }} />;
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
