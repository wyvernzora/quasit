import { PageHeader } from "../controls/page-header.js";
import { Unsettled, WorkflowSwitch } from "../workflows/list/table.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";
import { RunOnceButton } from "../workflows/live/run-once.js";
import { useSwitch } from "../workflows/live/switch.js";

/** The breadcrumb of a workflow's page: the workflows, then `last`. */
export const workflowCrumbs = (last: string) => [{ label: "Workflows", href: "#workflows" }, { label: last }];

/** The top of a workflow's page: its name, its switch and a button that runs it once now. Its state goes under it. */
export function WorkflowHeader({ workflow }: { readonly workflow: LiveWorkflow }) {
  const { question, toggle, askedId } = useSwitch();
  return (
    <>
      <PageHeader
        crumbs={workflowCrumbs(workflow.name)}
        title={workflow.name}
        chips={<WorkflowSwitch workflow={workflow} onSwitch={toggle} />}
        actions={<RunOnceButton workflow={workflow} />}
      />
      <Unsettled workflow={workflow} isAsked={askedId !== undefined} />
      {question}
    </>
  );
}
