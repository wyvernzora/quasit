/**
 * What a task no read listed goes by: its directory's name under `tasks/`, with a `~` before the last segment, which
 * the catalog takes in no task's name.
 */
export const unreadName = (path: string) => path.replace(/^tasks\//, "").replace(/[^/]*$/, "~$&");

/** The directory of a new task. */
export const directoryOf = (task: string) => "tasks/" + task;
