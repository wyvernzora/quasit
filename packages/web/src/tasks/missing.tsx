import { Page, PageHeader } from "../controls/page-header.js";
import type { DraftFiles } from "../draft/server.js";
import { RevertTask } from "../draft/revert-task.js";
import { TextLink } from "../controls/text-link.js";

import { deletedTasks } from "./drafted.js";
import type { WorkingTasks } from "./working.js";

interface Missing {
  readonly name: string;
  readonly tasks: WorkingTasks;
  readonly files: DraftFiles;
  readonly paths: readonly string[];
}

export function missingTaskPage({ name, tasks, files, paths }: Missing) {
  const deletedTask = deletedTasks(tasks, files).find(task => task.name === name);
  return (
    <Page label={"Task " + name}>
      <PageHeader title={tasks.data ? "No such task" : "Task " + name} />
      <p>
        {missingText(name, tasks, deletedTask !== undefined)}
        <TextLink href="#tasks">Back to the tasks</TextLink>
      </p>
      {deletedTask?.path !== undefined && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <RevertTask task={{ name: deletedTask.name, path: deletedTask.path }} published={paths} />
        </div>
      )}
    </Page>
  );
}

function missingText(name: string, tasks: WorkingTasks, deleted: boolean) {
  if (deleted) {
    return "The draft deletes the task " + name + ". ";
  }
  if (tasks.error !== undefined) {
    return "The tasks could not be read: " + tasks.error + ". ";
  }
  return tasks.data ? "The workspace has no task named " + name + ". " : "Reading the tasks… ";
}
