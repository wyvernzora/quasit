import { authoredDigest } from "../identity/digest.js";

import type { LinkedSet, LinkedTask, ProposedSet, ProposedTask } from "./members.js";
import { setNames } from "./names.js";
import type { Link, LinkedBinding, ProposedBinding, Selection } from "./target.js";

type TargetOf = (name: string) => Link["target"];

/** Whatever has the name now for a selection, and a link as it is. */
export function linkTo(link: Link | Selection, targetOf: TargetOf): Link {
  return link.select === undefined ? link : { spelling: link.select, target: targetOf(link.select) };
}

/** Link each selection to what has its name now, and leave each retained link as it is. */
export const linkTools = (tools: readonly ProposedBinding[], targetOf: TargetOf): LinkedBinding[] =>
  tools.map(binding => ({ ...binding, link: linkTo(binding.link, targetOf) }));

function linkTask(task: ProposedTask, targetOf: TargetOf): LinkedTask {
  const tools = linkTools(task.tools, targetOf);
  return { ...task, tools, authored: authoredDigest(task.parts, tools) };
}

/**
 * Link each selection to what has its name in the whole proposed set, so that new tasks can refer to each other. A
 * retained link stays exactly as it is, also one that leads nowhere while something has the name it spells.
 */
export function linkSet(set: ProposedSet): LinkedSet {
  const { targetOf } = setNames(set);
  return { ...set, tasks: set.tasks.map(task => linkTask(task, targetOf)) };
}
