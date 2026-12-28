import type { FilesAnswer } from "../../api/client.js";
import type { Workflow } from "../../settings/document.js";
import { shortName } from "../../tasks/sets.js";
import type { TaskEntry } from "../../tasks/entries.js";

/** A task's implementation file: `task.ts`, else `task.md`, under its path, as it is labelled and its text. */
export function codeFile(task: TaskEntry, files: FilesAnswer["files"]) {
  if (task.path === undefined) {
    return undefined;
  }
  for (const name of ["task.ts", "task.md"]) {
    const text = files[task.path + "/" + name];
    if (text !== undefined) {
      return { label: shortName(task.name) + "/" + name, name, text };
    }
  }
  return undefined;
}

/** The chip beside the file: the commit it was read at, short, and that it is only read here. */
export const codeChip = (commit: string | undefined) =>
  commit === undefined ? "Read-only" : "Published " + commit.slice(0, 7) + ", read-only";

/** The strip above the code: which other workflows start the same task, whom a change to it reaches too. */
export function othersText(workflows: readonly Workflow[], workflow: Workflow) {
  const others = workflows.filter(each => each.task === workflow.task && each.id !== workflow.id);
  const task = shortName(workflow.task);
  if (others.length === 0) {
    return { text: "No other workflow starts " + task + ".", shared: false };
  }
  const names = others.map(each => each.name).join(", ");
  return {
    text:
      "Also started by " +
      names +
      ". A change to " +
      task +
      " reaches " +
      (others.length > 1 ? "them" : "it") +
      " too.",
    shared: true,
  };
}
