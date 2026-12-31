import { authoredDigest } from "../identity/digest.js";

import type { LinkedSet, LinkedTask, ProposedSet, ProposedTask } from "./members.js";
import { setNames } from "./names.js";
import type { Link, ProposedBinding } from "./target.js";

type TargetOf = (name: string) => Link["target"];

function linkOf({ link }: ProposedBinding, targetOf: TargetOf): Link {
  return link.select === undefined ? link : { spelling: link.select, target: targetOf(link.select) };
}

function linkTask(task: ProposedTask, targetOf: TargetOf): LinkedTask {
  const tools = task.tools.map(binding => ({ ...binding, link: linkOf(binding, targetOf) }));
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
