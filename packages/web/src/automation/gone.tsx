import { Page, PageHeader } from "../controls/page-header.js";
import { live } from "../saved/members.js";

import type { AutomationForm } from "./config/form.js";
import { AutomationConfig } from "./config/tab.js";
import { automationCrumbs } from "./header.js";

interface Props {
  readonly form: AutomationForm;
  readonly onForm: (form: AutomationForm | undefined) => void;
}

/**
 * The page of an automation that the settings hold no more while something is typed for it, which is kept to be read.
 */
export function GoneAutomation({ form, onForm }: Props) {
  const { value } = live.useSnapshot();
  const { name } = form.base;
  return (
    <Page label={"Automation " + name}>
      <PageHeader crumbs={automationCrumbs(name)} title={name} />
      <AutomationConfig stored={undefined} tasks={value?.tasks} onSaved={() => undefined} {...{ form, onForm }} />
    </Page>
  );
}
