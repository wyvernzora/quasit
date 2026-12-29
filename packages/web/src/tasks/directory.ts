/** The directory of the task `task`. */
export const directoryOf = (task: string) => "tasks/" + task;

/** The name of the task in the directory `path`, whether it loads or not. */
export const nameAt = (path: string) => path.slice(directoryOf("").length);
