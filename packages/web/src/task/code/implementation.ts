import type { ReadWorkspaceFiles200 } from "@quasit/api";

import type { Workflow } from "../../settings/document.js";
import { shortName } from "../../tasks/sets.js";

/** The implementation of the task at `path`: its `task.ts`, else its `task.md`, as it is labelled and its text. */
export function codeFile(path: string, files: ReadWorkspaceFiles200["files"]) {
  for (const name of ["task.ts", "task.md"]) {
    const text = files[path + "/" + name];
    if (text !== undefined) {
      return { label: shortName(path) + "/" + name, name, text };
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
