import { join } from "node:path";

import type { Entry } from "../task/source.js";

/** Changes to one root of a workspace, by path below it with `/` separators: a text writes a file, `null` deletes it. */
export type Changes = ReadonlyMap<string, string | null>;

export const childPath = (parent: string, name: string) => (parent ? parent + "/" + name : name);

/** Each directory at or above a path of `changes`, kept by whether a change below it writes or deletes a file. */
function directoriesOf(changes: Changes) {
  const writes = new Set<string>();
  const deletes = new Set<string>();
  for (const [path, text] of changes) {
    const parts = path.split("/");
    for (let depth = 0; depth < parts.length; depth++) {
      (text === null ? deletes : writes).add(parts.slice(0, depth).join("/"));
    }
  }
  return { writes, deletes };
}

interface GoneRules {
  readonly changes: Changes;
  readonly markers: readonly string[];
}

/** What a judged directory's entry says: the directory stays, it says nothing, or it is a directory that must be gone. */
type EntryVerdict = "stays" | "silent" | "nested";

function entryVerdict(entry: Entry, path: string, task: boolean, { changes, markers }: GoneRules): EntryVerdict {
  if (entry.kind === "link") {
    return "stays";
  }
  if (markers.includes(entry.name)) {
    return entry.kind !== "file" || changes.get(childPath(path, entry.name)) !== null ? "stays" : "silent";
  }
  if (entry.kind !== "directory") {
    return task ? "silent" : "stays";
  }
  return !task || entry.name !== "cases" ? "nested" : "silent";
}

/**
 * Whether a directory D that the base holds is gone under `changes`, as a commit holding them would no longer hold
 * it. It is if and only if all of these hold: the changes write no file at or below D; they delete every marker file
 * the base holds in D; when the base holds no marker file in D, a namespace, D holds nothing but directories, while
 * a task's other files and its `cases/` go with it; every other directory in D is gone by this same rule; something
 * was removed, a marker file of D or a directory in it; and nothing in D the walk would judge is a link. Each
 * verdict is kept, so every directory is judged once, from a listing `listBase` gives.
 */
export function goneUnder(
  changes: Changes,
  markers: readonly string[],
  listBase: (path: string, directory: string) => Promise<Entry[]>,
) {
  const { writes, deletes } = directoriesOf(changes);
  const verdicts = new Map<string, Promise<boolean>>();
  const rules = { changes, markers };

  async function judge(path: string, directory: string) {
    if (writes.has(path) || !deletes.has(path)) {
      return false;
    }
    const entries = await listBase(path, directory);
    const task = entries.some(({ name }) => markers.includes(name));
    let removed = task;
    for (const entry of entries) {
      const verdict = entryVerdict(entry, path, task, rules);
      if (verdict === "stays") {
        return false;
      }
      if (verdict === "nested") {
        if (!(await gone(childPath(path, entry.name), join(directory, entry.name)))) {
          return false;
        }
        removed = true;
      }
    }
    return removed;
  }

  function gone(path: string, directory: string) {
    const verdict = verdicts.get(path) ?? judge(path, directory);
    verdicts.set(path, verdict);
    return verdict;
  }
  return gone;
}
