import type { FilesAnswer } from "../../api/client.js";
import { workingTasks } from "../../draft/overlay.js";
import type { DraftFiles } from "../../draft/server.js";
import { owningPaths } from "../../tasks/drafted.js";
import { shortName } from "../../tasks/sets.js";
import type { WorkingTasks } from "../../tasks/working.js";

import { type FilePlace, ownerOf } from "./problems.js";

/** A file of a task in the working state. */
export interface TaskFile {
  /** Its path in the task's directory. */
  readonly name: string;
  readonly path: string;
  /** Its name from the last segment of the task's. */
  readonly label: string;
  readonly text: string;
  /** Whether the draft holds it. */
  readonly holds: boolean;
  /** Its text in Published, which a change equal to it takes out of the draft; none when Published has no such file. */
  readonly published: string | undefined;
}

/** What tells a task's files: Published's texts, the draft's, and the tasks read. */
export interface FileSources {
  readonly published: Readonly<Record<string, string>>;
  readonly draft: DraftFiles;
  readonly tasks: Pick<WorkingTasks, "data" | "published">;
}

/**
 * Published's texts as read: none until they are, as a change back to one could not be told, and empty when they could
 * not be, so that what the draft holds can still be repaired.
 */
export const publishedTexts = ({ data, error }: { readonly data?: FilesAnswer; readonly error?: string }) =>
  data?.files ?? (error === undefined ? undefined : {});

/** The task's `task.ts`, else its `task.md`. */
const implementationOf = (names: ReadonlySet<string>) => ["task.ts", "task.md"].find(name => names.has(name));

/** A task's files as its Code tab lists them: its implementation, its manifest, then every other by path. */
function listed(names: readonly string[]) {
  const all = new Set(names);
  const first = [implementationOf(all), "task.yaml"].filter(name => name !== undefined && all.has(name));
  return [...new Set([...first, ...names.toSorted()])] as string[];
}

/**
 * Every file of the task in the working state, its saved cases included and those of a task inside its directory not,
 * each as the draft has it, else as Published does; without what the draft deletes.
 */
export function taskFiles(
  { name: task, path: directory }: { readonly name: string; readonly path: string },
  { published, draft, tasks: read }: FileSources,
): TaskFile[] {
  const tasks = workingTasks(owningPaths(read, draft), draft);
  const deployed = new Map(Object.entries(published));
  const files = new Map([...deployed, ...draft]);
  const names = [...files.keys()]
    .filter(path => typeof files.get(path) === "string" && ownerOf(path, tasks) === directory)
    .map(path => path.slice(directory.length + 1));
  return listed(names).map(name => {
    const path = directory + "/" + name;
    return {
      ...{ name, path, label: shortName(task) + "/" + name, text: files.get(path) ?? "" },
      ...{ holds: draft.has(path), published: deployed.get(path) },
    };
  });
}

const implementation = (files: readonly TaskFile[]) => implementationOf(new Set(files.map(({ name }) => name)));

/** The file the address names, or the implementation when it names none; none when the task has no such file. */
export const shownFile = (files: readonly TaskFile[], wanted: string | undefined) =>
  files.find(({ name }) => name === (wanted ?? implementation(files)));

/** How the address names the file `name`: not at all when it is the implementation. */
export const addressOf = (files: readonly TaskFile[], name: string) =>
  name === implementation(files) ? undefined : name;

/** The line to show in the file in view, when the place asked for is in it. */
export const lineIn = (file: TaskFile | undefined, place: FilePlace | undefined) =>
  place !== undefined && place.name === file?.name ? place.line : undefined;

/** What the tab says in place of a file the task does not have. */
export const missingFileText = (wanted: string | undefined) =>
  wanted === undefined
    ? "The workspace has no task.ts or task.md for this task."
    : "The task has no file named " + wanted + ".";
