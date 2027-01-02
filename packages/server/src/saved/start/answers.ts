import { engineNamesIn } from "../link/names.js";
import type { ProjectedBinding } from "../link/project.js";
import type { Situation } from "../activate/effect/situation.js";
import type { Refusal } from "../admit/refusal.js";
import { assumption } from "../check/content/assumed.js";
import type { TargetInterface } from "../check/content/bindings.js";
import { fixtureFault, schemaChecks } from "../check/content/cases.js";
import { targetKey } from "../check/content/notes.js";

import type { AllowedStart } from "./argument.js";
import type { Admitting } from "./start.js";

type Told = Pick<Admitting, "tools" | "toolsOf">;

/** What a target takes and gives, or nothing where that is not known. */
function interfaceOf({ tools, toolsOf }: Told, situation: Situation, named: ProjectedBinding) {
  const { kind, id } = named.target;
  if (kind === "task") {
    return situation.tasks.get(id)?.contract ?? undefined;
  }
  if (kind === "builtin") {
    return tools.find(one => one.id === id)?.tool.contract;
  }
  const connection = situation.connections.get(id);
  // What a binding expects is what its check held it to, whatever was seen of the tool before that or since.
  const seen = connection && !named.binding.expected ? toolsOf(connection) : [];
  const found = assumption(named, [{ id, basis: "same destination", tools: seen }])?.tool;
  return found && { ...found.contract, schemaTier: found.schemaTier };
}

/** By `targetKey`, what is known of all that the tasks of a run call. The check held each to one interface. */
function interfacesIn(told: Told, { situation, terms }: AllowedStart) {
  const bound = terms.tasks.flatMap(({ id }) => {
    const projection = situation.projections.get(id);
    return projection?.state === "whole" ? projection.tools : [];
  });
  return new Map(
    bound.flatMap((named): [string, TargetInterface][] => {
      const known = interfaceOf(told, situation, named);
      return known ? [[targetKey(named.target), { schemaTier: undefined, ...known }]] : [];
    }),
  );
}

/** Why a test is refused for an answer that it is given, by the rule for the answers of a case: the first of each target. */
export function answerRefusals(told: Told, allowed: AllowedStart): readonly Refusal[] {
  const { situation, basis } = allowed;
  if (basis.answers.length === 0) {
    return [];
  }
  const { tasks, connections } = situation;
  const builtins = told.tools.map(({ id, tool }) => ({ id, name: tool.contract.name }));
  const nameOf = engineNamesIn({ tasks: [...tasks.values()], builtins, connections: [...connections.values()] });
  const setting = {
    interfaces: interfacesIn(told, allowed),
    isThere: (target: ProjectedBinding["target"]) => nameOf(target) !== undefined,
    mismatchIn: schemaChecks(),
  };
  const refused = new Map<string, Refusal>();
  for (const { target, output, ...one } of basis.answers) {
    const texts = { target, outputText: JSON.stringify(output) };
    const fault = fixtureFault(
      one.kind === "recorded"
        ? { kind: one.kind, ...texts, inputText: JSON.stringify(one.input) }
        : { kind: one.kind, ...texts },
      setting,
    );
    const key = targetKey(target);
    if (fault && !refused.has(key)) {
      refused.set(key, { code: fault.code, ...target, ...fault.mismatch });
    }
  }
  return [...refused.values()];
}
