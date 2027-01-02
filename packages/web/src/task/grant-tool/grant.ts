import type { EditedTool } from "../../draft/task-values.js";
import { shortName } from "../../tasks/sets.js";

import type { Offered } from "./offered.js";

const maxLength = 64;

/** The first of `base`, `base-2`, `base-3` and so on that is not taken, `base` cut so that it is no longer than an alias may be. */
function freeAlias(base: string, taken: ReadonlySet<string>) {
  let alias = base.slice(0, maxLength);
  for (let count = 2; taken.has(alias); count++) {
    const suffix = "-" + String(count);
    alias = base.slice(0, maxLength - suffix.length) + suffix;
  }
  return alias;
}

/**
 * The tools of a task once it is granted `items` too. An alias is the last segment of what it leads to, in the characters
 * that an alias may have. One that is taken, or reserved for a prompt task's answer, gets a number. A tool that needs a
 * namespace gets the ID of the task, which no other task has and a rename leaves.
 */
export function withGrants(
  tools: readonly EditedTool[],
  items: readonly Pick<Offered, "target" | "leadsTo" | "namespaced">[],
  taskId: string,
): EditedTool[] {
  const taken = new Set(["submit_response", ...tools.map(({ alias }) => alias)]);
  const added = items.map(({ target, leadsTo, namespaced }) => {
    const alias = freeAlias(shortName(target).replace(/[^a-zA-Z0-9_-]/gu, "-"), taken);
    taken.add(alias);
    return { alias, target: leadsTo, ...(namespaced && { with: { namespace: taskId } }) };
  });
  return [...tools, ...added];
}

/** The tools of a task without those of these names. */
export const withoutGrants = (tools: readonly EditedTool[], aliases: readonly (string | undefined)[]) =>
  tools.filter(({ alias }) => !aliases.includes(alias));
