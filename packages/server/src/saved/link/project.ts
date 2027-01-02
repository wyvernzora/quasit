import type { ToolBinding } from "@quasit/core";

import { executionDigest } from "../identity/digest.js";
import type { Digest } from "../identity/ids.js";

import type { LinkedSet, LinkedTask } from "./members.js";
import { engineNamesIn } from "./names.js";
import type { LinkedBinding, Target } from "./target.js";

/** A binding as the engine has it, beside the exact target that a policy decides about. */
export interface ProjectedBinding {
  readonly binding: ToolBinding;
  readonly target: Target;
}

/** A link whose target is not in the set. */
export type BrokenLink = Pick<LinkedBinding, "alias" | "target">;

type Projected = Pick<LinkedTask, "id" | "version" | "authored">;

/** One task in its set. With a broken link it has no bindings, so that nothing can execute it. */
export type Projection =
  | (Projected & {
      readonly state: "whole";
      readonly tools: readonly ProjectedBinding[];
      readonly execution: Digest;
    })
  | (Projected & { readonly state: "broken"; readonly broken: readonly BrokenLink[] });

type EngineNames = ReturnType<typeof engineNamesIn>;

/** One binding of a task, or the link that it has where this leads nowhere. */
export function projectBinding({ target, ...rest }: LinkedBinding, nameOf: EngineNames): ProjectedBinding | BrokenLink {
  const name = nameOf(target);
  return name === undefined ? { alias: rest.alias, target } : { binding: { ...rest, target: name }, target };
}

function projectTask({ id, version, authored, product, tools }: LinkedTask, nameOf: EngineNames): Projection {
  const projected = tools.map(binding => projectBinding(binding, nameOf));
  const identity = { id, version, authored };
  const broken = projected.filter(entry => "alias" in entry);
  if (broken.length > 0) {
    return { ...identity, state: "broken", broken };
  }
  const whole = projected.filter(entry => "binding" in entry);
  const bindings = whole.map(({ binding }) => binding);
  return { ...identity, state: "whole", tools: whole, execution: executionDigest({ authored, product, bindings }) };
}

/** Each task of the set, in its order, with every link to what it leads to in this set. Grants nothing. */
export function projectSet(set: LinkedSet): Projection[] {
  const nameOf = engineNamesIn(set);
  return set.tasks.map(task => projectTask(task, nameOf));
}
