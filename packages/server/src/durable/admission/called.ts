import { engineName } from "../../saved/link/names.js";
import type { Target } from "../../saved/link/target.js";

import type { RunSelectors } from "./selectors.js";

/** What people, models and the code of tasks are told where the engine, which knows a run's things by ID, names one. */
export interface Called {
  /** What the engine's name of a target stands for. */
  readonly targetOf: (name: string) => { readonly name: string; readonly target: Target } | undefined;
  /** A text of the engine or of a driver, with names in the place of IDs. */
  readonly told: (text: string) => string;
}

const ids = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** The name of a connection, whose tools are called by it and their own. */
const ownerName = (target: Target, name: string) =>
  target.kind === "connection" ? name.slice(0, -`/${target.tool}`.length) : name;

/** What everything that a run can reach was called when it was admitted. */
export function calledIn({ tasks }: Pick<RunSelectors, "tasks">): Called {
  const reached = [
    ...tasks.map(({ id, name }) => ({ name, target: { kind: "task", id } as const })),
    ...tasks.flatMap(({ bindings }) => bindings.map(({ name, target }) => ({ name, target }))),
  ];
  const targets = new Map(reached.map(one => [engineName(one.target, one.name), one]));
  const names = new Map<string, string>(reached.map(({ name, target }) => [target.id, ownerName(target, name)]));
  return {
    targetOf: name => targets.get(name),
    told: text => text.replace(ids, id => names.get(id) ?? id),
  };
}
