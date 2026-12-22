import type { WorkspaceCatalog } from "@quasit/catalog";

/**
 * A catalog whose target a pull replaces in one assignment. Each run takes one snapshot when it starts and resolves
 * every call against it, so a run in flight keeps the tasks it started with and only later runs see the new ones.
 */
export function catalogHolder(initial: WorkspaceCatalog) {
  let current = initial;
  return {
    snapshot: () => current.snapshot(),
    replace(next: WorkspaceCatalog) {
      current = next;
    },
  };
}
