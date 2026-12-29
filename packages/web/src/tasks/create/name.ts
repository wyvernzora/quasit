import type { DraftFiles } from "../../draft/server.js";
import type { DraftState } from "../../draft/store.js";
import type { TaskEntry } from "../entries.js";
import { directoryOf } from "../directory.js";
import { pathsOf, shownTasks } from "../drafted.js";
import { inSet } from "../sets.js";
import type { WorkingTasks } from "../working.js";

/** What a new task's name must not collide with: the tasks known, Published's and the draft's, and the draft's files. */
export interface Taken {
  readonly tasks: readonly TaskEntry[];
  readonly files: DraftFiles;
}

export const newTaskLabel = (set: string) => (set === "" ? "New task" : "New task in " + set);

export const fullName = (set: string, name: string) => (set === "" ? name : set + "/" + name);

/** The catalog's rule for a segment of a task's name, which is the name of its directory too. */
const segment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

/** Why no directory of a task or a set may be named `name`, for the names the catalog reads something else at. */
function reservedText(name: string) {
  if (name === "cases") {
    return "A directory named cases holds a task’s saved cases. Use another name.";
  }
  return ["task.yaml", "task.ts", "task.md"].includes(name)
    ? "A file named " + name + " belongs to a task. Use another name."
    : undefined;
}

/** The catalog's bounds on a path of a draft: its bytes, and its directories below `tasks/`. */
const maxBytes = 1024;
const maxDirectories = 32;

/** How long a name in the set may be for the longer of its files' paths. A path of the catalog's names is ASCII. */
const roomIn = (set: string) => maxBytes - (directoryOf(fullName(set, "")) + "/task.yaml").length;

/** Whether a task's files, but for its name, may be written into the set. */
function writable(set: string, tasks: readonly TaskEntry[]) {
  const directories = set.split("/");
  return (
    directories.every(each => segment.test(each) && reservedText(each) === undefined) &&
    directories.length < maxDirectories &&
    roomIn(set) > 0 &&
    mountOf(set, tasks) === undefined
  );
}

/** Whether what is known of the draft and of its tasks is what their last reads answered, with nothing left to store. */
const current = (draft: Pick<DraftState, "status" | "error" | "saving">, { settled, error }: WorkingTasks) =>
  draft.status === "read" && draft.error === undefined && !draft.saving && settled && error === undefined;

/**
 * What the names of new tasks in the set must not collide with, or none while no task can be created there: until the
 * last read of each of the draft, Published's tasks and the working state's has ended and none failed, while anything
 * typed or reverted is not stored, and in a set no task is in or none can go into.
 */
export function takenIn(
  set: string,
  draft: Pick<DraftState, "status" | "error" | "saving" | "files" | "stored">,
  working: WorkingTasks,
): Taken | undefined {
  const { data, published } = working;
  if (!current(draft, working) || data === undefined || published === undefined) {
    return undefined;
  }
  const tasks = shownTasks(working, draft)?.tasks ?? [];
  const open = set === "" || (tasks.some(({ name }) => inSet(name, set)) && writable(set, tasks));
  return open ? { files: draft.files, tasks: [...tasks, ...published.tasks] } : undefined;
}

/** Whether files of the draft stand directly in the directory of the task `full`. */
const holdsTask = (files: DraftFiles, full: string) =>
  [...files].some(([path, text]) => text !== null && path.slice(0, path.lastIndexOf("/")) === directoryOf(full));

/** Whether a task or its files stand where the task `full` would go. */
function taken(full: string, { tasks, files }: Taken) {
  return (
    tasks.some(({ name }) => name === full) || pathsOf(tasks).includes(directoryOf(full)) || holdsTask(files, full)
  );
}

/** The mount whose tasks a task `full` would be named among, which the catalog refuses. */
const mountOf = (full: string, tasks: readonly TaskEntry[]) =>
  tasks
    .filter(({ unlisted }) => unlisted === "mounted")
    .map(({ name }) => name.split("/")[0])
    .find(namespace => namespace === full.split("/")[0]);

/** Why a new task cannot be named `name` in the set, or none when it can. */
export function nameError(name: string, set: string, known: Taken) {
  if (name === "") {
    return "Enter a name.";
  }
  if (!segment.test(name)) {
    return "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";
  }
  const reserved = reservedText(name);
  if (reserved !== undefined) {
    return reserved;
  }
  if (name.length > roomIn(set)) {
    return "The name is too long. Use at most " + String(roomIn(set)) + " characters.";
  }
  const full = fullName(set, name);
  if (taken(full, known)) {
    return "A task named " + name + " already exists.";
  }
  const mount = mountOf(full, known.tasks);
  return mount === undefined
    ? undefined
    : "The tasks of " + mount + " come from a mount, which takes no task from here.";
}
