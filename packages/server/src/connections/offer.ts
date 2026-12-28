import type { ToolSource } from "@quasit/core";

import type { Built } from "./lease.js";
import { ConnectionProblem, type Deployed, takenName } from "./problems.js";
import type { Slot } from "./slot.js";

/** What the holder offers to whatever starts next. */
export interface Offer {
  readonly using: Built[];
  readonly sources: ToolSource[];
  readonly broken: Set<string>;
  readonly names: string[];
}

/** Stands for a broken connection, so a run that binds one of its tools fails as the connection being unavailable. */
const unavailable = (name: string): ToolSource => ({
  name,
  list: () => Promise.reject(new Error("Broken connection")),
});

export const problemsOf = (slots: ReadonlyMap<string, Slot>, deployed: Deployed) =>
  [...slots].flatMap(
    ([name, { built }]) => (built instanceof ConnectionProblem ? built : takenName(name, deployed)) ?? [],
  );

/** The working connections of `slots`, those named in `found` left out and offered as unavailable sources. */
export function offerOf(slots: ReadonlyMap<string, Slot>, found: ReturnType<typeof problemsOf>): Offer {
  const broken = new Set(found.map(({ name }) => name));
  const using: Built[] = [];
  const names: string[] = [];
  for (const [name, { built }] of slots) {
    if (built instanceof ConnectionProblem || broken.has(name)) {
      continue;
    }
    using.push(built);
    names.push(name);
  }
  const sources = [...using.flatMap(({ connections }) => connections.sources), ...[...broken].map(unavailable)];
  return { using, sources, broken, names };
}
