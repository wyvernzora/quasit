import { Page, PageHeader } from "../controls/page-header.js";
import { live } from "../saved/members.js";

import type { WorkflowForm } from "./config/form.js";
import { WorkflowConfig } from "./config/tab.js";
import { workflowCrumbs } from "./header.js";

interface Props {
  readonly form: WorkflowForm;
  readonly onForm: (form: WorkflowForm | undefined) => void;
}

/** The page of a workflow that the settings hold no more while something is typed for it, which is kept to be read. */
export function GoneWorkflow({ form, onForm }: Props) {
  const { value } = live.useSnapshot();
  const { name } = form.base;
  return (
    <Page label={"Workflow " + name}>
      <PageHeader crumbs={workflowCrumbs(name)} title={name} />
      <WorkflowConfig stored={undefined} tasks={value?.tasks} onSaved={() => undefined} {...{ form, onForm }} />
    </Page>
  );
}
