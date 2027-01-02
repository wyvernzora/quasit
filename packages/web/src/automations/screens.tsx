import type { Route } from "../routes/hashes.js";
import { settings } from "../saved/settings.js";
import { useHeldDraft } from "../automation/config/use-draft.js";
import { GoneAutomation } from "../automation/gone.js";
import { NewAutomationPage } from "../automation/new.js";
import { typedForm, AutomationPage } from "../automation/page.js";

import { AutomationList } from "./list/view.js";
import { AutomationMissing } from "./missing.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
}

/** The automations: the list, which keeps its place under an automation's page, and the page that the route names. */
export function AutomationScreens({ active, at }: Props) {
  const { id, task, set } = at;
  return (
    <>
      <div hidden={id !== undefined}>
        <AutomationList active={active && id === undefined} set={set} />
      </div>
      {id === "new" ? <NewAutomationPage task={task} /> : id !== undefined && <OpenedAutomation {...{ active, at }} />}
    </>
  );
}

function OpenedAutomation({ active, at: { id, wfTab = "runs" } }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const automation = now?.automations.find(({ automationId }) => automationId === id);
  const [form, onForm] = useHeldDraft(typedForm, id ?? "", undefined);
  if (now && automation) {
    return (
      <AutomationPage key={id} automation={automation} automations={now.automations} tab={wfTab} active={active} />
    );
  }
  return now && form ? (
    <GoneAutomation key={id} {...{ form, onForm }} />
  ) : (
    <AutomationMissing read={now !== undefined && error === undefined} error={error} />
  );
}
