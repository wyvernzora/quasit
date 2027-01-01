import { workingTasks } from "../../draft/overlay.js";
import type { DraftFiles } from "../../draft/server.js";
import { owningPaths } from "../../tasks/drafted.js";
import { shortName } from "../../tasks/sets.js";
import type { WorkingTasks } from "../../tasks/working.js";

import { ownerOf } from "./problems.js";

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

/** The task's `task.ts`, else its `task.md`. */
const implementationOf = (names: ReadonlySet<string>) => ["task.ts", "task.md"].find(name => names.has(name));

/** A task's files as its Code tab lists them: its implementation, its manifest, then every other by path. */
function listed(names: readonly string[]) {
  const all = new Set(names);
  const first = [implementationOf(all), "task.yaml"].filter(name => name !== undefined && all.has(name));
  return [...new Set([...first, ...names.toSorted()])] as string[];
}

/**
 * Every file of the task in `directory` in the working state, its saved cases included and those of a task inside its directory not,
 * each as the draft has it, else as Published does; without what the draft deletes.
 */
export function taskFiles(directory: string, { published, draft, tasks: read }: FileSources): TaskFile[] {
  const tasks = workingTasks(owningPaths(read), draft);
  const deployed = new Map(Object.entries(published));
  const files = new Map([...deployed, ...draft]);
  const names = [...files.keys()]
    .filter(path => typeof files.get(path) === "string" && ownerOf(path, tasks) === directory)
    .map(path => path.slice(directory.length + 1));
  return listed(names).map(name => {
    const path = directory + "/" + name;
    return {
      ...{ name, path, label: shortName(directory) + "/" + name, text: files.get(path) ?? "" },
      ...{ holds: draft.has(path), published: deployed.get(path) },
    };
  });
}
