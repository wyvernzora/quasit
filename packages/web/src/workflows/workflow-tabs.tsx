import type { ReadWorkspaceFiles200 } from "@quasit/api";

import { Reading } from "../controls/read-failure.js";
import type { useRead } from "../reads/use-read.js";
import type { Workflow } from "../settings/document.js";
import type { SettingsStore } from "../settings/use-document.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import type { TasksAnswer } from "../tasks/entries.js";
import { WorkflowCode } from "../workflow/code-tab.js";
import type { WorkflowForm } from "../workflow/config/form.js";
import { WorkflowConfig } from "../workflow/config/tab.js";

type Read<T> = ReturnType<typeof useRead<T>>;

interface ConfigTab {
  readonly workflow: Workflow;
  readonly form: WorkflowForm | undefined;
  readonly setForm: (form: WorkflowForm | undefined) => void;
  readonly saved: (form: WorkflowForm) => void;
  readonly contracts: Read<ContractsAnswer>;
  readonly settings: SettingsStore;
}

/** The Config tab: the form over the workflow, once the tools it may call are read. */
export const configTab = ({ workflow, form, setForm, saved, contracts, settings }: ConfigTab) =>
  contracts.data && form ? (
    <WorkflowConfig
      base={workflow}
      form={form}
      onForm={setForm}
      onSaved={saved}
      contracts={contracts.data}
      settings={settings}
    />
  ) : (
    <Reading what="The tasks" error={contracts.error} onRetry={contracts.reload} />
  );

interface CodeTab {
  readonly workflow: Workflow;
  readonly workflows: readonly Workflow[];
  readonly tasks: Read<TasksAnswer>;
  readonly files: Read<ReadWorkspaceFiles200>;
}

/** The Code tab: the code of the workflow's task, once the tasks and the files are read. */
export const codeTab = ({ workflow, workflows, tasks, files }: CodeTab) => (
  <WorkflowCode
    workflow={workflow}
    workflows={workflows}
    task={tasks.data?.tasks.find(entry => entry.name === workflow.task)}
    files={tasks.data && files.data}
    error={files.error ?? tasks.error}
    onRetry={() => {
      tasks.reload();
      files.reload();
    }}
  />
);
