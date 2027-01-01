import type { Route } from "../routes/hashes.js";
import { settings } from "../saved/settings.js";
import { WorkflowPage } from "../workflow/page.js";

import { WorkflowList } from "./list/view.js";
import { WorkflowMissing } from "./missing.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
}

/** The workflows: the list, which keeps its place under a workflow's page, and the page that the route names. */
export function WorkflowScreens({ active, at: { id, wfTab = "runs" } }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const workflow = now?.workflows.find(({ workflowId }) => workflowId === id);
  return (
    <>
      <div hidden={id !== undefined}>
        <WorkflowList active={active && id === undefined} />
      </div>
      {id !== undefined && !workflow && (
        <WorkflowMissing read={now !== undefined && error === undefined} error={error} />
      )}
      {now && workflow && (
        <WorkflowPage key={id} workflow={workflow} workflows={now.workflows} tab={wfTab} active={active} />
      )}
    </>
  );
}
