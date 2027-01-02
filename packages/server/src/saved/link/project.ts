import type { ToolBinding } from "@quasit/core";

import { executionDigest } from "../identity/digest.js";
import type { Digest } from "../identity/ids.js";

import type { LinkedSet, LinkedTask } from "./members.js";
import { currentName, type SetNames, setNames } from "./names.js";
import type { LinkedBinding, Target } from "./target.js";

/** A binding under today's names, beside the exact target that a policy decides about. */
export interface ProjectedBinding {
  readonly binding: ToolBinding;
  readonly target: Target;
}

/** A link whose target is not in the set. */
export type BrokenLink = Pick<LinkedBinding, "alias" | "target">;

type Projected = Pick<LinkedTask, "id" | "version" | "name" | "authored">;

/** One task under the names of its set. With a broken link it has no bindings, so that nothing can execute it. */
export type Projection =
  | (Projected & {
      readonly state: "whole";
      readonly tools: readonly ProjectedBinding[];
      readonly execution: Digest;
    })
  | (Projected & { readonly state: "broken"; readonly broken: readonly BrokenLink[] });

function projectBinding(caller: string, binding: LinkedBinding, names: SetNames): ProjectedBinding | BrokenLink {
  const { target, ...rest } = binding;
  const name = currentName(binding, caller, names);
  return name === undefined ? { alias: rest.alias, target } : { binding: { ...rest, target: name }, target };
}

function projectTask({ id, version, name, authored, product, tools }: LinkedTask, names: SetNames): Projection {
  const projected = tools.map(binding => projectBinding(name, binding, names));
  const identity = { id, version, name, authored };
  const broken = projected.filter(entry => "alias" in entry);
  if (broken.length > 0) {
    return { ...identity, state: "broken", broken };
  }
  const whole = projected.filter(entry => "binding" in entry);
  const bindings = whole.map(({ binding }) => binding);
  return {
    ...identity,
    state: "whole",
    tools: whole,
    execution: executionDigest({ authored, product, name, bindings }),
  };
}

/** Each task of the set, in its order, with every link under the name that its target has in this set. Grants nothing. */
export function projectSet(set: LinkedSet): Projection[] {
  const names = setNames(set);
  return set.tasks.map(task => projectTask(task, names));
}
