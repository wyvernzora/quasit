import type { Refusal } from "../admit/refusal.js";

/** Ends a preparation, which answers the refusals. It never leaves one. */
export class RefusedStart extends Error {
  override name = "RefusedStart";

  constructor(...refusals: readonly Refusal[]) {
    super("The run is refused");
    this.refusals = refusals;
  }

  readonly refusals: readonly Refusal[];
}
