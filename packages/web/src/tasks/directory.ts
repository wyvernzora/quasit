/** What stands before the last segment of an unread task's name: the catalog takes `~` in no segment of a task's name. */
const mark = "~";

/** What a task no read listed goes by: its directory's name under `tasks/`, marked, so that no task has the same name. */
export const unreadName = (path: string) => path.replace(/^tasks\//, "").replace(/[^/]*$/, mark + "$&");

/** The directory a new or an unread task's name stands for. */
export const directoryOf = (task: string) => "tasks/" + task.replace(mark, "");
