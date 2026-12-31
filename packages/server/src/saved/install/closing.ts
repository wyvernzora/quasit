export interface Transition {
  /** The generation it is to commit. Another transition can intend the same one, so it does not identify this. */
  readonly generation: number;
  /** Undefined until it is known, however the transaction seemed to end. */
  outcome?: "committed" | "rolled back";
}

/** What one transition makes of one dependency. */
export interface Closing {
  readonly transition: Transition;
  /** Whether the dependency has no target in the intended generation, so that nothing can be installed for it. */
  readonly missing: boolean;
  /** What a rollback goes back to. */
  before: Closing | undefined;
  /** Set while work may start on the dependency, and never the same twice. */
  access?: symbol;
  failed: boolean;
}

/** The latest closing of each dependency. One that was never closed is not ready. */
export type Dependencies = Map<string, Closing>;

/** The generation in force for a dependency, whatever an unsettled transition intends. */
export function committedGeneration(closing: Closing | undefined): number | undefined {
  let latest = closing;
  while (latest && latest.transition.outcome !== "committed") {
    latest = latest.before;
  }
  return latest?.transition.generation;
}

/** Go back to what was before `closing`, unless a later transition has closed the dependency since. */
export function restore(dependencies: Dependencies, id: string, closing: Closing) {
  if (dependencies.get(id) !== closing) {
    return;
  }
  let { before } = closing;
  while (before?.transition.outcome === "rolled back") {
    before = before.before;
  }
  if (!before) {
    dependencies.delete(id);
    return;
  }
  if (before.access) {
    // A new one, so that what was prepared before the closing stays revoked.
    before.access = Symbol(id);
  }
  dependencies.set(id, before);
}
