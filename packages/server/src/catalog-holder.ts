import type { Overlay, OverlayCatalog } from "@quasit/catalog";

/**
 * A catalog whose target a pull replaces in one assignment. Each run takes one snapshot when it starts and resolves
 * every call against it, so a run in flight keeps the tasks it started with and only later runs see the new ones. A
 * load under an overlay reads the current target too.
 */
export function catalogHolder(initial: OverlayCatalog) {
  let current = initial;
  return {
    snapshot: () => current.snapshot(),
    overlaid: (overlay: Overlay) => current.overlaid(overlay),
    replace(next: OverlayCatalog) {
      current = next;
    },
  };
}
