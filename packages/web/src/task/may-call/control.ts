import type { Edited } from "../../manifest/document.js";

import type { Calls } from "./calls.js";
import type { Grant } from "./grants.js";

/** The control that removes a grant: its words, and the `task.yaml` without the grant when it can be used. */
export interface RemoveControl {
  readonly label: string;
  readonly title: string;
  readonly text?: string;
}

const disabled = (name: string, why: string, title: string): RemoveControl => ({
  label: "Can’t remove " + name + ": " + why,
  title,
});

/**
 * The control of a grant whose `removal` from the file is known: disabled while the code calls it, when the file's form
 * does not let it be taken out, and until the check has told whether it is called.
 */
export function removeControl({ alias, node, uncalled }: Grant, calls: Calls, removal: Edited): RemoveControl {
  const line = calls === "reading" ? undefined : calls.lines.get(alias);
  if (line !== undefined) {
    const called = "task.ts calls it on line " + String(line);
    return disabled(node.title, called, called + ". Remove the call first.");
  }
  if ("refusal" in removal) {
    return disabled(node.title, "it is removed in the text of task.yaml", removal.refusal);
  }
  if (calls === "reading") {
    return disabled(node.title, "the check is being read", "Reading the check…");
  }
  return {
    label: "Remove the grant for " + node.title + (uncalled ? ", never called" : ""),
    title: "Remove grant (goes into the draft)",
    text: removal.text,
  };
}

/** The toast once the grant for `target` left the draft's `task.yaml` of `task`, `started` when that began the draft. */
export const removedText = (target: string, task: string, started: boolean) =>
  (started ? "Started a draft. " : "") +
  ("Removed the grant for " + target + " from " + task + " in the draft. It applies when you publish.");
