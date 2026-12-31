/** What a task format cannot accept, for whoever shows it to the author. Nothing here quotes what was written. */
export interface TaskProblem {
  readonly field: "source" | "options";
  /** The same for the same mistake, whatever the message says. */
  readonly reason: string;
  /** Given where the message of the refusal quotes the author or repeats the position. */
  readonly explanation?: string;
  /** Where in the options, as a JSON Pointer. */
  readonly pointer?: string;
  /** Where in the source, counted from 1, the column in UTF-16 units. */
  readonly line?: number;
  readonly column?: number;
}

/**
 * Thrown by a `TaskFormat` for a mistake that only the author can correct, and that the same text always gives. Any
 * other error of a format says nothing of the task.
 */
export class TaskRefusal extends Error {
  override name = "TaskRefusal";

  constructor(
    message: string,
    readonly problem: TaskProblem,
  ) {
    super(message);
  }
}
