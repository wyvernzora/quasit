import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError, type ToolBinding } from "@quasit/core";

import { executionDigest } from "../identity/digest.js";
import type { Digest } from "../identity/ids.js";

import type { LinkedSet, LinkedTask } from "./members.js";
import { setNames } from "./names.js";
import type { Link, LinkedBinding, Target } from "./target.js";

/** A binding under today's names, beside the exact target that a policy decides about. */
export interface ProjectedBinding {
  readonly binding: ToolBinding;
  readonly target: Target;
}

/** A link that was never resolved, or whose target is not in the set. */
export interface BrokenLink {
  readonly alias: string;
  readonly link: Link;
}

type Projected = Pick<LinkedTask, "id" | "version" | "name" | "authored">;

/** One task under the names of its set. With a broken link it has no bindings, so that nothing can execute it. */
export type Projection =
  | (Projected & {
      readonly state: "whole";
      readonly tools: readonly ProjectedBinding[];
      readonly execution: Digest;
    })
  | (Projected & { readonly state: "broken"; readonly broken: readonly BrokenLink[] });

type Names = ReturnType<typeof setNames>;

/** The evaluator goes by the name alone, so a name that would lead it to anything but the target refuses the set. */
function projectBinding(caller: string, { link, ...rest }: LinkedBinding, names: Names): ProjectedBinding | BrokenLink {
  const { target } = link;
  const name = target.kind === "unresolved" ? undefined : names.nameOf(target);
  if (target.kind === "unresolved" || name === undefined) {
    return { alias: rest.alias, link };
  }
  if (!isDeepStrictEqual(names.targetOf(name), target)) {
    const place = `${rest.alias} of ${caller}`;
    throw new QuasitError(codes.invalid, `The name "${name}" does not lead to the target of ${place}`);
  }
  return { binding: { ...rest, target: name }, target };
}

function projectTask({ id, version, name, authored, product, tools }: LinkedTask, names: Names): Projection {
  const projected = tools.map(binding => projectBinding(name, binding, names));
  const identity = { id, version, name, authored };
  const broken = projected.filter(entry => "link" in entry);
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
