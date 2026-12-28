import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { Note, PanelTitle } from "../controls/panel.js";
import { SettingsFailure } from "../controls/read-failure.js";
import { newWorkflowHash } from "../routes/hashes.js";
import { workflowProblem } from "../settings/document.js";
import type { SettingsStore } from "../settings/use-document.js";

import { folderLabel, inFolder } from "./folders.js";
import { FolderPanel } from "./folder-panel.js";
import { useWorkflowLive } from "./use-live.js";
import { useWorkflowActions } from "./actions.js";
import { type WorkflowRow, WorkflowsTable } from "./table.js";

interface Props {
  readonly settings: SettingsStore;
  /** The folder the list is narrowed to, "" for unsorted, `undefined` for all. */
  readonly folder: string | undefined;
  /** Whether the list is shown, which is when its runs and next times refresh. */
  readonly active: boolean;
}

/** A button that opens a new workflow filed in the folder in view, or in an empty list's panel one that is unsorted. */
function NewButton({ folder, empty = false }: { readonly folder: string | undefined; readonly empty?: boolean }) {
  return (
    <ConsoleButton
      look={empty ? "now" : "plain"}
      onClick={() => {
        location.hash = newWorkflowHash(empty ? undefined : folder);
      }}
    >
      <Icon name="plus" />
      {empty || folder === undefined ? "New workflow" : "New workflow in " + folderLabel(folder)}
    </ConsoleButton>
  );
}

/**
 * The workflows of the settings document beside the folders they are filed in, narrowed to a folder: each with its
 * switch, its trigger, its newest run and when it next runs, and a button that runs it once now.
 */
export function WorkflowList({ settings, folder, active }: Props) {
  const { answer, busy, error } = settings.state;
  const workflows = answer?.settings.workflows ?? [];
  const live = useWorkflowLive(
    workflows.map(workflow => workflow.id),
    active,
  );
  const actions = useWorkflowActions(settings);
  const rows = workflows
    .map((workflow, index) => ({ workflow, problem: workflowProblem(answer?.problems ?? [], index) }))
    .filter(({ workflow }) => inFolder(workflow, folder));
  const title = folder === undefined ? "Workflows" : "Folder " + folderLabel(folder);
  return (
    <Page label="Workflows">
      <PageHeader title="Workflows" actions={<NewButton folder={folder} />} />
      {error && <SettingsFailure error={error} />}
      {answer === undefined ? (
        !error && <p className="text-muted-foreground">Reading the workflows…</p>
      ) : (
        <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
          <FolderPanel workflows={workflows} current={folder} />
          <section aria-label={title} className="flex min-w-0 flex-col gap-2">
            {folder !== undefined && <PanelTitle>{title}</PanelTitle>}
            {rows.length === 0 ? emptyNote(folder) : listTable({ rows, live, busy: busy !== undefined, actions })}
          </section>
        </div>
      )}
    </Page>
  );
}

/** What the list's panel says with no workflow in view, with a button that opens one. */
const emptyNote = (folder: string | undefined) => (
  <Note
    title={folder === undefined ? "No workflows yet" : "No workflows in " + folderLabel(folder)}
    action={<NewButton folder={folder} empty />}
  >
    A workflow starts a task on a schedule, or each time a polling task returns items. Saving one applies at once.
  </Note>
);

interface ListTable {
  readonly rows: readonly WorkflowRow[];
  readonly live: ReturnType<typeof useWorkflowLive>;
  readonly busy: boolean;
  readonly actions: ReturnType<typeof useWorkflowActions>;
}

const listTable = ({ rows, live, busy, actions }: ListTable) => (
  <WorkflowsTable
    rows={rows}
    last={live.last}
    nextAt={live.nextAt}
    busy={busy}
    onSwitch={workflow => {
      actions.toggle(workflow, "Settings apply at once; nothing to publish.");
    }}
    onRunOnce={actions.run}
  />
);
