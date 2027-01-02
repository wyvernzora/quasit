import type { Route } from "../routes/hashes.js";
import { settings } from "../saved/settings.js";
import { useHeldDraft } from "../workflow/config/use-draft.js";
import { GoneWorkflow } from "../workflow/gone.js";
import { NewWorkflowPage } from "../workflow/new.js";
import { typedForm, WorkflowPage } from "../workflow/page.js";

import { WorkflowList } from "./list/view.js";
import { WorkflowMissing } from "./missing.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
}

/** The workflows: the list, which keeps its place under a workflow's page, and the page that the route names. */
export function WorkflowScreens({ active, at }: Props) {
  const { id, task, set } = at;
  return (
    <>
      <div hidden={id !== undefined}>
        <WorkflowList active={active && id === undefined} set={set} />
      </div>
      {id === "new" ? <NewWorkflowPage task={task} /> : id !== undefined && <OpenedWorkflow {...{ active, at }} />}
    </>
  );
}

function OpenedWorkflow({ active, at: { id, wfTab = "runs" } }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const workflow = now?.workflows.find(({ workflowId }) => workflowId === id);
  const [form, onForm] = useHeldDraft(typedForm, id ?? "", undefined);
  if (now && workflow) {
    return <WorkflowPage key={id} workflow={workflow} workflows={now.workflows} tab={wfTab} active={active} />;
  }
  return now && form ? (
    <GoneWorkflow key={id} {...{ form, onForm }} />
  ) : (
    <WorkflowMissing read={now !== undefined && error === undefined} error={error} />
  );
}
