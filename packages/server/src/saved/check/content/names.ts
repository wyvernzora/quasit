import { codes, QuasitError, type ToolBinding } from "@quasit/core";

import type { LinkableSet } from "../../link/members.js";
import { currentName, refuseConnectionNames, type SetNames, setNames } from "../../link/names.js";
import type { LinkedBinding, Target } from "../../link/target.js";
import type { CheckFinding } from "../result.js";

import type { TaskNotes } from "./notes.js";

/** A binding under the name that its target has in the snapshot. */
export interface NamedBinding {
  readonly binding: ToolBinding;
  readonly target: Target;
}

/** Whether `refuse` finds the names at fault. Its message quotes them. */
function isRefused(refuse: () => void) {
  try {
    refuse();
    return false;
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      return true;
    }
    throw error;
  }
}

/** The names of what is checked, read both ways, or nothing if one of them could mean two things. */
export function namesOf(set: LinkableSet, found: CheckFinding[]) {
  const refused = isRefused(() => {
    refuseConnectionNames(set.connections);
  });
  if (refused) {
    found.push({ code: "connection_name", message: "The name of a connection is empty or has a slash" });
  }
  let names: SetNames | undefined;
  const isAmbiguous = isRefused(() => {
    names = setNames(set);
  });
  if (isAmbiguous) {
    found.push({ code: "ambiguous_names", message: "Two tasks, tools or connections cannot be told apart by name" });
  }
  return names;
}

/** Nothing for a link that leads nowhere, which is noted. */
function namedBinding(names: SetNames, linked: LinkedBinding, notes: TaskNotes): NamedBinding | undefined {
  const { link, ...rest } = linked;
  const { target } = link;
  const { alias } = rest;
  const fault = (code: string, message: string) => {
    notes.findings.push({ code, message, field: "tools", alias });
  };
  let name: string | undefined;
  if (isRefused(() => (name = currentName(linked, notes.member.name, names)))) {
    fault("ambiguous_name", "The name of what this binding leads to means something else");
    return undefined;
  }
  if (target.kind === "unresolved" || name === undefined) {
    fault("broken_link", "What this binding leads to is not there");
    return undefined;
  }
  return { binding: { ...rest, target: name }, target };
}

/** Those of the bindings that lead somewhere, in their order. */
export const namedBindings = (names: SetNames, tools: readonly LinkedBinding[], notes: TaskNotes) =>
  tools.map(linked => namedBinding(names, linked, notes)).filter(named => named !== undefined);
