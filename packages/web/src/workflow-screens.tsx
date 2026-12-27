import { type FilesAnswer, get } from "./api.js";
import { usePoll } from "./hooks.js";
import type { ContractsAnswer } from "./may-call.js";
import { Page, PageHeader } from "./page-header.js";
import { folderHash, type Route } from "./route.js";
import { workflowProblem } from "./settings.js";
import type { TasksAnswer } from "./tasks.js";
import { TextLink } from "./text-link.js";
import type { SettingsStore } from "./use-settings.js";
import { useWorkflowActions } from "./workflow-actions.js";
import { WorkflowList } from "./workflow-list.js";
import { WorkflowCode } from "./workflow-code-tab.js";
import { WorkflowConfig } from "./workflow-config.js";
import { formOf } from "./workflow-form.js";
import { WorkflowPage } from "./workflow-page.js";
import { formFields } from "./workflow-schema.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The workflows: the list, which stays mounted under a workflow's page so that it keeps its place, and the page of the
 * workflow the route names, with the tasks and the tools they may call read again each time a page opens.
 */
export function WorkflowScreens({ active, at, settings }: Props) {
  const opened = at.id ?? "";
  const tasks = usePoll(() => get<TasksAnswer>("/tasks"), 0, false, "tasks " + opened);
  const files = usePoll(() => get<FilesAnswer>("/files"), 0, false, "files " + opened);
  const contracts = usePoll(() => get<ContractsAnswer>("/contracts"), 0, false, "contracts " + opened);
  const actions = useWorkflowActions(settings);
  const { answer, busy } = settings.state;
  const workflows = answer?.settings.workflows ?? [];
  const index = workflows.findIndex(workflow => workflow.id === at.id);
  const workflow = workflows[index];
  const problems = answer?.problems ?? [];
  return (
    <>
      <div hidden={at.id !== undefined}>
        <WorkflowList settings={settings} folder={at.folder} active={active && at.id === undefined} />
      </div>
      {at.id !== undefined && workflow === undefined && (
        <Page label="Workflow">
          <PageHeader title={answer ? "No such workflow" : "Workflow"} />
          <p>
            {answer ? "The settings have no workflow with this ID. " : "Reading the workflows… "}
            <TextLink href={folderHash()}>Back to the workflows</TextLink>
          </p>
        </Page>
      )}
      {workflow && (
        <WorkflowPage
          key={workflow.id}
          workflow={workflow}
          problem={workflowProblem(problems, index)}
          problems={problems}
          tasks={tasks.data?.tasks}
          contracts={contracts.data}
          tab={at.wfTab ?? "runs"}
          busy={busy !== undefined}
          onSwitch={() => {
            actions.toggle(workflow, "Applies at once; nothing to publish.");
          }}
          onRun={actions.run}
          active={active}
          config={
            contracts.data ? (
              <WorkflowConfig
                base={workflow}
                initial={formOf(workflow, formFields(contracts.data, workflow))}
                contracts={contracts.data}
                settings={settings}
              />
            ) : (
              <p className="text-muted-foreground">
                {contracts.error === undefined
                  ? "Reading the tasks…"
                  : "The tasks could not be read: " + contracts.error}
              </p>
            )
          }
          code={
            <WorkflowCode
              workflow={workflow}
              workflows={workflows}
              task={tasks.data?.tasks.find(entry => entry.name === workflow.task)}
              files={tasks.data && files.data}
              error={files.error ?? tasks.error}
            />
          }
        />
      )}
    </>
  );
}
