import type { Session } from "../draft/session.js";
import type { useFound } from "../draft/findings.js";
import type { TaskValues } from "../draft/task-values.js";
import type { TaskRow } from "../tasks/entries.js";
import type { DraftMark, Linked } from "../tasks/saved.js";

/** What the parts of a task's page show: the task as it is typed here, among the others as the draft has them. */
export interface TaskView {
  readonly session: Session;
  readonly values: TaskValues;
  /** What was last saved of it. */
  readonly original: TaskValues;
  readonly row: TaskRow;
  readonly linked: Linked;
  /** What the draft makes of it, or none of one that is live as it is. */
  readonly mark: DraftMark | undefined;
  /** Whether it was read what is live, without which nothing tells what the draft makes of the task. */
  readonly isLiveRead: boolean;
  /** Whether the live automations were read, without which nothing tells what starts it. */
  readonly areAutomationsRead: boolean;
  readonly faults: ReturnType<typeof useFound>;
}

/** What is edited, in words: what the draft makes of the task, or what is live as it is. */
export const editedText = ({ mark, isLiveRead }: Pick<TaskView, "mark" | "isLiveRead">) =>
  mark ?? (isLiveRead ? "Published. Editing starts a draft." : "What is published is not read yet.");
