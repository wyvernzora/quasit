import { Chip } from "../controls/chip.js";
import { Tabs, TabsContent } from "../components/ui/tabs.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { PageTab, PageTabs } from "../controls/page-tabs.js";
import { Reading } from "../controls/read-failure.js";
import type { Route } from "../routes/hashes.js";
import type { SettingsStore } from "../settings/use-document.js";

import { useDraft } from "./config/use-draft.js";
import { WorkflowConfig } from "./config/tab.js";
import { duplicateForm, missingCopy, newForm } from "./config/drafts.js";
import { folderCrumbs } from "./header.js";
import { pollable, startable } from "./config/schema.js";

interface Props {
  readonly at: Route;
  readonly contracts: { readonly data?: ContractsAnswer; readonly error?: string; readonly reload: () => void };
  readonly settings: SettingsStore;
}

/**
 * A workflow not saved yet: filed in the folder and starting the task it was opened with, or a copy of a workflow,
 * on a page with only its Configuration tab.
 */
export function NewWorkflowPage({ at, contracts: { data: contracts, error, reload }, settings }: Props) {
  const copied = settings.state.answer?.settings.workflows.find(workflow => workflow.id === at.copy);
  const missing = missingCopy(at.copy, settings.state.answer?.settings.workflows);
  const read = at.copy === undefined || settings.state.answer !== undefined;
  const key = [at.folder, at.task, at.copy].join("\n");
  const [form, setForm, saved] = useDraft(
    key,
    !contracts || !read
      ? undefined
      : copied
        ? duplicateForm(copied)
        : newForm(
            { ...(at.folder !== undefined && { folder: at.folder }), ...(at.task !== undefined && { task: at.task }) },
            startable(contracts),
            pollable(contracts),
          ),
  );
  return (
    <Page label="New workflow">
      <PageHeader
        crumbs={folderCrumbs(form?.folder ?? at.folder ?? "", "New workflow")}
        title="New workflow"
        chips={<Chip icon="off">Not saved</Chip>}
      />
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
          ) : read ? (
            <Reading what="The tasks" error={error} onRetry={reload} />
          ) : (
            <Reading
              what="The settings"
              error={settings.state.error}
              onRetry={() => {
                location.reload();
              }}
            />
          )}
        </TabsContent>
      </Tabs>
    </Page>
  );
}
