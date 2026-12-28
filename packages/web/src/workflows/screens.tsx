import { type FilesAnswer, get } from "../api/client.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import { Reading } from "../controls/read-failure.js";
import type { Route } from "../routes/hashes.js";
import { workflowProblem } from "../settings/document.js";
import type { TasksAnswer } from "../tasks/entries.js";
import { useDraft } from "../workflow/config/use-draft.js";
import { firstFailure, pageReads, useRead } from "../reads/use-read.js";
import type { SettingsStore } from "../settings/use-document.js";
import { NewWorkflowPage } from "../workflow/new.js";
import { WorkflowCode } from "../workflow/code-tab.js";
import { WorkflowConfig } from "../workflow/config/tab.js";
import { formOf } from "../workflow/config/form.js";
import { WorkflowPage } from "../workflow/page.js";

import { WorkflowMissing } from "./missing.js";
import { WorkflowList } from "./list.js";
import { useWorkflowActions } from "./actions.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The workflows: the list, which stays mounted under a workflow's page so that it keeps its place, and the page of the
 * workflow the route names, whose form is kept here so that switching its tabs keeps what was typed, with the tasks
 * and the tools they may call read again each time a page opens, and not while the screens are hidden.
 */
export function WorkflowScreens({ active, at, settings }: Props) {
  const opened = pageReads(active, at.id);
  const tasks = useRead(() => get<TasksAnswer>("/tasks"), opened);
  const files = useRead(() => get<FilesAnswer>("/files"), opened);
  const contracts = useRead(() => get<ContractsAnswer>("/contracts"), opened);
  const actions = useWorkflowActions(settings);
  const { answer, busy } = settings.state;
  const workflows = answer?.settings.workflows ?? [];
  const index = workflows.findIndex(workflow => workflow.id === at.id);
  const workflow = workflows[index];
  const problems = answer?.problems ?? [];
  const [form, setForm, saved] = useDraft(workflow?.id ?? "", workflow && formOf(workflow));
  return (
    <>
      <div hidden={at.id !== undefined}>
        <WorkflowList settings={settings} folder={at.folder} active={active && at.id === undefined} />
      </div>
      {at.id === "new" && <NewWorkflowPage at={at} contracts={contracts} settings={settings} />}
      {at.id !== undefined && at.id !== "new" && workflow === undefined && (
        <WorkflowMissing read={answer !== undefined} error={settings.state.error} />
      )}
      {workflow && (
        <WorkflowPage
          key={workflow.id}
          workflow={workflow}
          problem={workflowProblem(problems, index)}
          problems={problems}
          tasks={tasks.data?.tasks}
          contracts={contracts.data}
          failure={firstFailure([
            ["The tasks", tasks],
            ["The tools it may call", contracts],
          ])}
          tab={at.wfTab ?? "runs"}
          busy={busy !== undefined}
          onSwitch={() => {
            actions.toggle(workflow, "Applies at once; nothing to publish.");
          }}
          onRun={actions.run}
          active={active}
          config={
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
            )
          }
          code={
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
          }
        />
      )}
    </>
  );
}
