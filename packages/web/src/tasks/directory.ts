/** The directory of the task `task`, unless its manifest names it otherwise. */
export const directoryOf = (task: string) => "tasks/" + task;

/**
 * What the page calls the directory `path` when no loaded task tells its name: its name under `tasks/`, with a `~`
 * before the last segment, which the catalog takes in no task's name.
 */
export const markedName = (path: string) => path.replace(/^tasks\//, "").replace(/[^/]*$/, "~$&");

/** The directory that a `markedName` stands for, or none for a task's own name. */
export const markedDirectory = (name: string) =>
  /(?:^|\/)~[^/]*$/.test(name) ? directoryOf(name.replace(/~([^/]*)$/, "$1")) : undefined;
