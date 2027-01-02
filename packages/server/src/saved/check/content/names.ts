import { engineNamesIn, type Linkable } from "../../link/names.js";
import { projectBinding, type ProjectedBinding } from "../../link/project.js";
import type { LinkedBinding } from "../../link/target.js";

import { type TaskNotes, toldTarget } from "./notes.js";

/** What projects those of the bindings that lead somewhere, in their order. One that leads nowhere is noted. */
export function bindingNamer(set: Linkable) {
  const nameOf = engineNamesIn(set);
  return (tools: readonly LinkedBinding[], { findings }: TaskNotes): readonly ProjectedBinding[] =>
    tools.flatMap(tool => {
      const projected = projectBinding(tool, nameOf);
      if ("binding" in projected) {
        return [projected];
      }
      const message = `What this binding leads to is not there: ${toldTarget(projected.target)}`;
      findings.push({ code: "broken_link", message, field: "tools", alias: projected.alias });
      return [];
    });
}
