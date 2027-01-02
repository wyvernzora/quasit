import type { Blocker } from "../activate/effect/reach.js";

/** Why a run is not admitted. It names things by their IDs and quotes no value. */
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
   * - `no_private_state`: a test is to call one of the server's own tools that would act on what live runs share. It can
   *   be given an answer for the tool.
   * - `other_owner`: the case is of another task.
   * - `unknown_automation`: the settings have no such automation.
   * - `disabled`: only who asks for it starts the automation.
   * - `polled`, `scheduled`: the automation is started by its source, or by its schedule, and not by what asks.
   * - `not_failure_task`: the settings have another task for failures, or none.
   * - `input_refused`: the schema of the task refuses the input.
   * - `broken_target`: a test is given an answer for something that is not there.
   * - `schema_mismatch`: a test is given an answer that its target cannot give, or one to an input that it does not take.
   * - `unrecordable`: what the run is given is too large, nests too deeply or has a number that JSON has not, or a
   *   test is asked for in a form that no request has.
   * - `grants_refused`: a model grant is over the limits of the run.
   * - `unknown_check`: there is no evidence under the ID that the snapshot was checked for this test.
   * - `other_test`: the check was of other permissions or other answers.
   * - `outdated_check`: the check has expired, or was made with something that is not in force now.
   * - `changed`, `closed`: what a run was prepared for has changed since, or is being replaced. It can be tried again.
   */
  readonly code: string;
  readonly kind: Blocker["kind"] | "builtin" | "case" | "check";
  /**
   * Of `input_refused` and `schema_mismatch`, as a JSON Pointer into the input, or into the answer with its `input` and
   * `output`.
   */
  readonly pointer?: string;
  /** What is wrong there, as a `Mismatch` has it. */
  readonly message?: string;
}
