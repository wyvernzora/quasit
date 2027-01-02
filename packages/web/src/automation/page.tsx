import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Page } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { type AutomationTab, automationHash } from "../routes/hashes.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import type { LiveTasks, LiveAutomation } from "../automations/live/entries.js";

import { AutomationCode } from "./code-tab.js";
import { formOf, type AutomationForm } from "./config/form.js";
import { AutomationConfig } from "./config/tab.js";
import { draftHolder, useHeldDraft } from "./config/use-draft.js";
import { AutomationHeader } from "./header.js";
import { useDayStats, AutomationRuns } from "./runs.js";

interface Props {
  readonly automation: LiveAutomation;
  readonly automations: readonly LiveAutomation[];
  readonly tab: AutomationTab;
  /** Whether the page is shown, which is when its runs refresh. */
  readonly active: boolean;
}

/** One automation's page: its header, its tabs and the tab in view, which is in the address. */
export function AutomationPage({ automation, automations, tab, active }: Props) {
  const { automationId, name } = automation;
  const stats = useDayStats(automationId, active);
  const { value, error } = live.useSnapshot();
  const retry = () => void live.refresh();
  const { error: unread } = settings.useSnapshot();
  return (
    <Page label={"Automation " + name}>
      <AutomationHeader automation={automation} />
      {unread !== undefined && (
        <ReadFailure what="The settings" error={unread} onRetry={() => void settings.refresh()} />
      )}
      {value && error !== undefined && <ReadFailure what="The tasks" error={error} onRetry={retry} />}
      <Tabs
        value={tab}
        onValueChange={next => {
          location.hash = automationHash(automationId, next as AutomationTab);
        }}
        className="gap-3.5"
      >
        {automationTabs(stats.data?.runs)}
        <TabsContent value="runs" className="flex flex-col gap-3.5">
          <AutomationRuns automation={automationId} stats={stats} active={active && tab === "runs"} />
        </TabsContent>
        {!value && tab !== "runs" && <Reading what="The tasks" error={error} onRetry={retry} />}
        <TabsContent value="config" className="flex flex-col gap-3.5">
          {value && <SavedConfig automation={automation} tasks={value.tasks} />}
        </TabsContent>
        <TabsContent value="code" className="flex flex-col gap-3.5">
          {value && <AutomationCode {...{ automation, automations }} task={value.tasks.get(automation.taskId)} />}
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** The form typed in and not saved, held here so that it outlives its tab and its page. */
export const typedForm = draftHolder<AutomationForm>();

/** The form of an automation that is live, as it was left or else as the automation is. */
function SavedConfig({ automation, tasks }: { readonly automation: LiveAutomation; readonly tasks: LiveTasks }) {
  const asStored = formOf(automation);
  const [form = asStored, onForm, onSaved] = useHeldDraft(typedForm, automation.automationId, asStored);
  return <AutomationConfig stored={automation} {...{ form, onForm, onSaved, tasks }} />;
}

/** The row of an automation's tabs, Runs with how many ran in the last day once that is read. */
const automationTabs = (runs: number | undefined) => (
  <PageTabs>
    <PageTab value="runs" className="gap-1.5">
      Runs
      {runs !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{runs}</span>}
    </PageTab>
    <PageTab value="config">Configuration</PageTab>
    <PageTab value="code">Code</PageTab>
  </PageTabs>
);
