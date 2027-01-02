import { Tabs, TabsContent } from "../components/ui/tabs.js";
import { Chip } from "../controls/chip.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { draft, live, taskAt } from "../saved/members.js";

import { newForm } from "./config/drafts.js";
import { AutomationConfig } from "./config/tab.js";
import { useDraft } from "./config/use-draft.js";
import { useNameFocus } from "./config/use-name-focus.js";
import { automationCrumbs } from "./header.js";

/** An automation not saved yet, starting the task of an address if one is given, on a page with only its form. */
export function NewAutomationPage({ task }: { readonly task: string | undefined }) {
  const read = live.useSnapshot();
  const { value, error } = read;
  const retry = () => void live.refresh();
  const asked = task === undefined ? undefined : (taskAt(task, value)?.taskId ?? "");
  const key = task ?? "";
  const [form, setForm, saved] = useDraft(key, value && newForm(asked, value.tasks));
  useNameFocus(key, form !== undefined);
  return (
    <Page label="New automation">
      <PageHeader
        crumbs={automationCrumbs("New automation")}
        title="New automation"
        chips={<Chip icon="off">Not saved</Chip>}
      />
      {failedRead(read, retry)}
      <Tabs value="config" className="gap-3.5">
        <PageTabs>
          <PageTab value="config">Configuration</PageTab>
        </PageTabs>
        <TabsContent value="config" className="flex flex-col gap-3.5">
          {asked === "" && unpublished(read, task)}
          {form && value ? (
            <AutomationConfig
              key={key}
              stored={undefined}
              form={form}
              onForm={setForm}
              onSaved={saved}
              tasks={value.tasks}
            />
          ) : (
            <Reading what="The tasks" error={error} onRetry={retry} />
          )}
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** That the tasks shown are those of an earlier read. */
const failedRead = ({ value, error }: ReturnType<typeof live.useSnapshot>, onRetry: () => void) =>
  value && error !== undefined && <ReadFailure what="The tasks" error={error} onRetry={onRetry} />;

const unpublished = ({ value, error }: ReturnType<typeof live.useSnapshot>, address = "") =>
  value && error === undefined && <Unpublished address={address} />;

/** That the task of an address is not published, by the name that it has in the draft. */
export function Unpublished({ address }: { readonly address: string }) {
  const name = taskAt(address, draft.useSnapshot().value)?.name ?? address;
  return (
    <p role="alert" className="text-bad">
      There is no published task {name}, so publish it first or choose another one.
    </p>
  );
}
