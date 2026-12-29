import { type FilesAnswer, get } from "../api/client.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import type { Route } from "../routes/hashes.js";
import { type SettingsAnswer, workflowProblem } from "../settings/document.js";
import type { TasksAnswer } from "../tasks/entries.js";
import { draftHolder, useHeldDraft } from "../workflow/config/use-draft.js";
import { firstFailure, pageReads, useRead } from "../reads/use-read.js";
import type { SettingsStore } from "../settings/use-document.js";
import { NewWorkflowPage } from "../workflow/new.js";
import { formOf, type WorkflowForm } from "../workflow/config/form.js";
import { WorkflowPage } from "../workflow/page.js";

import { WorkflowMissing } from "./missing.js";
import { WorkflowList } from "./list.js";
import { useWorkflowActions } from "./actions.js";
import { codeTab, configTab } from "./workflow-tabs.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/** The form typed in and not saved, held here so that following another commit, which makes the screens anew, keeps it. */
const typedForm = draftHolder<WorkflowForm>();

/**
 * The workflows: the list, which stays mounted under a workflow's page so that it keeps its place, and the page of the
 * workflow the route names, whose form outlives it so that switching its tabs keeps what was typed, with the tasks
 * and the tools they may call read again each time a page opens, and not while the screens are hidden.
 */
export function WorkflowScreens({ active, at, settings }: Props) {
  const { tasks, files, contracts } = usePageReads(pageReads(active, at.id));
  const actions = useWorkflowActions(settings);
  const { answer, busy } = settings.state;
  const { workflows, index, workflow, problems, missing } = workflowInView(answer, at.id);
  const [form, setForm, saved] = useHeldDraft(typedForm, workflow?.id ?? "", workflow && formOf(workflow));
  return (
    <>
      <div hidden={at.id !== undefined}>
        <WorkflowList settings={settings} folder={at.folder} active={active && at.id === undefined} />
      </div>
      {at.id === "new" && <NewWorkflowPage at={at} contracts={contracts} settings={settings} />}
      {missing && <WorkflowMissing read={answer !== undefined} error={settings.state.error} />}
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
          config={configTab({ workflow, form, setForm, saved, contracts, settings })}
          code={codeTab({ workflow, workflows, tasks, files })}
        />
      )}
    </>
  );
}

/** The document's workflows, the one the route names and its index, and the server's problems with them. */
function workflowInView(answer: SettingsAnswer | undefined, id: string | undefined) {
  const workflows = answer?.settings.workflows ?? [];
  const index = workflows.findIndex(workflow => workflow.id === id);
  const workflow = workflows[index];
  const problems = answer?.problems ?? [];
  const missing = id !== undefined && id !== "new" && workflow === undefined;
  return { workflows, index, workflow, problems, missing };
}

/** The tasks, the files and the tools they may call, read again each time a page opens. */
function usePageReads(opened: string | undefined) {
  const tasks = useRead(() => get<TasksAnswer>("/tasks"), opened);
  const files = useRead(() => get<FilesAnswer>("/files"), opened);
  const contracts = useRead(() => get<ContractsAnswer>("/contracts"), opened);
  return { tasks, files, contracts };
}
