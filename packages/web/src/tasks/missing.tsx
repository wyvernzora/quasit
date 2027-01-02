import { Page, PageHeader } from "../controls/page-header.js";
import { TextLink } from "../controls/text-link.js";
import { type Members, taskAt } from "../saved/members.js";

import { TaskReads } from "./reads.js";

interface Props {
  readonly address: string;
  /** The task's ID once a task had the address. */
  readonly taskId: string;
  /** Whether the draft that is shown is the one that is selected now, which has the task if it is there. */
  readonly isRead: boolean;
  readonly live: Members | undefined;
}

/** The page of an address that no task of the draft has, or has yet. */
export function MissingTask({ address, taskId, isRead, live }: Props) {
  const name = taskAt(taskId, live)?.name;
  return (
    <Page label={"Task " + (name ?? address)}>
      <PageHeader title={isRead ? "No such task" : "Task " + (name ?? address)} />
      <TaskReads />
      <p>
        {isRead ? missingText(address, taskId, name) : "Reading the task… "}
        <TextLink href="#tasks">Back to the tasks</TextLink>
      </p>
    </Page>
  );
}

function missingText(address: string, taskId: string, live: string | undefined) {
  if (live !== undefined) {
    return "The draft deletes the task " + live + ". ";
  }
  return taskId === address
    ? "The draft has no task with the name or the ID " + address + ". "
    : "The task " + address + " was deleted. ";
}
