import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { SealedInputFailure } from "../../durable/history/input.js";

/** Why a run is not proven. Each says that something of the run itself is not as it was admitted. */
export type RunDamage =
  | Exclude<SealedInputFailure, "unavailable">
  /** The argument names a key that the server does not have, which may have it again. */
  | "key_missing"
  /** The argument does not open as that of this run. */
  | "unreadable"
  /** What is sealed in the argument and what is kept beside the run are not the same. */
  | "selector_mismatch"
  /** What is stored of the saved versions is not what the run was admitted with. */
  | "selection_mismatch"
  /** A saved version or its evidence is gone or cannot be read. */
  | "damaged_record";

/** It says nothing of what is stored but the name of a selector. */
export class RunRefusal extends Error {
  override name = "RunRefusal";

  constructor(
    readonly damage: RunDamage,
    /** The first that differs, where one does. */
    readonly selector?: keyof RunSelectors,
  ) {
    super(selector === undefined ? damage : `${damage}: ${selector}`);
  }
}
