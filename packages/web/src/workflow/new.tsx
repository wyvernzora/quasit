import { Chip } from "../controls/chip.js";
import { Tabs, TabsContent } from "../components/ui/tabs.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { Reading } from "../controls/read-failure.js";
import type { Route } from "../routes/hashes.js";
import type { SettingsStore } from "../settings/use-document.js";

import { useDraft } from "./config/use-draft.js";
import { useNameFocus } from "./config/use-name-focus.js";
import { WorkflowConfig } from "./config/tab.js";
import { filedIn, missingCopy, openedKey, startingForm } from "./config/drafts.js";
import { folderCrumbs } from "./header.js";

interface Props {
  readonly at: Route;
  readonly contracts: { readonly data?: ContractsAnswer; readonly error?: string; readonly reload: () => void };
  readonly settings: SettingsStore;
}

/**
 * A workflow not saved yet: starting the task it was opened with, filed in the folder given or else the task's set, or
 * a copy of a workflow, on a page with only its Configuration tab.
 */
export function NewWorkflowPage({ at, contracts: { data: contracts, error, reload }, settings }: Props) {
  const copied = settings.state.answer?.settings.workflows.find(workflow => workflow.id === at.copy);
  const missing = missingCopy(at.copy, settings.state.answer?.settings.workflows);
  const read = at.copy === undefined || settings.state.answer !== undefined;
  const key = openedKey(at);
  const [form, setForm, saved] = useDraft(key, startingForm({ at, contracts, read, copied }));
  useNameFocus(key, form !== undefined && settings.state.busy === undefined);
  return (
    <Page label="New workflow">
      {newHeader(form?.folder ?? filedIn(at))}
      <Tabs value="config" className="gap-3.5">
        <PageTabs>
          <PageTab value="config">Configuration</PageTab>
        </PageTabs>
        <TabsContent value="config" className="flex flex-col gap-3.5">
          {missing !== undefined && (
            <p role="alert" className="text-bad">
              {missing}
            </p>
          )}
          {form && contracts ? (
            <WorkflowConfig
              key={key}
              base={undefined}
              form={form}
              onForm={setForm}
              onSaved={saved}
              contracts={contracts}
              settings={settings}
            />
          ) : (
            notReady({ read, error, reload, settings })
          )}
        </TabsContent>
      </Tabs>
    </Page>
  );
}

interface NotReady {
  readonly read: boolean;
  readonly error: string | undefined;
  readonly reload: () => void;
  readonly settings: SettingsStore;
}

/** What the tab says while the tasks, or the settings a copy is made from, are not read. */
const notReady = ({ read, error, reload, settings }: NotReady) =>
  read ? (
    <Reading what="The tasks" error={error} onRetry={reload} />
  ) : (
    <Reading
      what="The settings"
      error={settings.state.error}
      onRetry={() => {
        location.reload();
      }}
    />
  );

const newHeader = (folder: string) => (
  <PageHeader
    crumbs={folderCrumbs(folder, "New workflow")}
    title="New workflow"
    chips={<Chip icon="off">Not saved</Chip>}
  />
);
