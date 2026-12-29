import { Page, PageHeader } from "../controls/page-header.js";
import type { DraftFiles } from "../draft/server.js";
import { RevertTask } from "../draft/revert-task.js";
import { TextLink } from "../controls/text-link.js";

import { deletedPath } from "./drafted.js";
import type { WorkingTasks } from "./working.js";

interface Missing {
  readonly name: string;
  readonly tasks: WorkingTasks;
  readonly files: DraftFiles;
}

export function missingTaskPage({ name, tasks, files }: Missing) {
  const deleted = deletedPath(name, tasks, files);
  return (
    <Page label={"Task " + name}>
      <PageHeader title={isRead(tasks) ? "No such task" : "Task " + name} />
      <p>
        {missingText(name, tasks, deleted !== undefined)}
        <TextLink href="#tasks">Back to the tasks</TextLink>
      </p>
      {deleted !== undefined && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <RevertTask task={{ name, path: deleted }} />
        </div>
      )}
    </Page>
  );
}

/** Whether the tasks answer for the draft as stored, which a task just created is in once they are read again. */
const isRead = ({ data, settled }: WorkingTasks) => data !== undefined && settled;

function missingText(name: string, tasks: WorkingTasks, deleted: boolean) {
  if (deleted) {
    return "The draft deletes the task " + name + ". ";
  }
  if (tasks.error !== undefined) {
    return "The tasks could not be read: " + tasks.error + ". ";
  }
  return isRead(tasks) ? "The workspace has no task named " + name + ". " : "Reading the tasks… ";
}
