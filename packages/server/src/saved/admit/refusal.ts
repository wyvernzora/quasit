import type { Blocker } from "../activate/effect/reach.js";

/** Why a run is not admitted. It names things by their IDs and quotes nothing. */
export interface Refusal extends Omit<Blocker, "kind"> {
  /**
   * Of a `Blocker`, or one of these:
   *
   * - `not_granted`: the policy refuses one of the server's own tools as the task binds it.
   * - `not_checked`: the task has another product, or one for another ABI, than the check had that the run rests on. If
   *   no one check is of all that a live run reaches, it names all of that.
   * - `no_authority`: the settings give an access of which there is no valid count.
   * - `not_reached`: a test is to do something that its root does not lead to, or to pay for a task in another version
   *   than the one that it reaches.
   * - `other_owner`: the case is of another task.
   */
  readonly code: string;
  readonly kind: Blocker["kind"] | "builtin" | "case";
}
