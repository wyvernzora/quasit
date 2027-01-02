import type { JsonObject, TaskLimits } from "@quasit/core";

import type { SavedModelGrant } from "../../../saved/admit/asked.js";
import type { Target } from "../../../saved/link/target.js";
import type { AuthorityRow } from "../../../store/saved/operations/authorities.js";
import type { RunSelectors } from "../../admission/selectors.js";
import type { StoredTool } from "../kinds.js";

/** An access that the run was given. Once its count is another, or is revoked, the access is not that one any more. */
export type HeldAuthority = Omit<AuthorityRow, "revoked">;

/** One win of a key by the poll that started the run, which the run holds until it ends. */
export interface RunClaim {
  readonly key: string;
  /** Differs from that of every other win of the key. */
  readonly id: string;
  /** In epoch milliseconds. */
  readonly expiresAt: number;
}

/** What started the run. Its origin does not tell a schedule from a poll, of which only the first decides once it runs. */
export type StartedBy =
  | { readonly kind: "request" }
  /** `at` is the instant that the schedule has, in epoch milliseconds. */
  | { readonly kind: "schedule"; readonly at: number }
  | { readonly kind: "poll"; readonly claims: readonly RunClaim[] }
  | { readonly kind: "failure" }
  | { readonly kind: "test" };

/**
 * An answer that a test was given for the calls of one target. A call gets the one that was recorded for its very input,
 * or else the `mock`, in whatever order they are. So no target has two of either that answer the same call.
 */
export type GivenAnswer =
  | { readonly target: Target; readonly kind: "recorded"; readonly input: JsonObject; readonly output: JsonObject }
  | { readonly target: Target; readonly kind: "mock"; readonly output: JsonObject };

export interface SavedTestRules {
  /** Null for a test of a saved case, which has its own. */
  readonly answers: readonly GivenAnswer[] | null;
  /** All that the test may pay for. */
  readonly modelGrants: readonly SavedModelGrant[];
}

/**
 * All that a run of saved tasks is given. What a binding may call is in the selectors. What the settings, a saved case
 * or a product holds is not repeated: the selectors name each by its digest.
 */
export interface SavedRunBody {
  readonly selectors: RunSelectors;
  /** Each access that the run was given, by the UTF-8 of its kind and then of its subject. */
  readonly authorities: readonly HeldAuthority[];
  /** The automation whose action the run is, if it is one's. */
  readonly workflow: string | null;
  readonly start: StartedBy;
  /** Null for a test of a saved case, which has its own. */
  readonly input: JsonObject | null;
  readonly limits: Readonly<TaskLimits>;
  /**
   * The server's own tools that the tasks of the run bind, as they were when it was admitted. Which of them it may call
   * is in the selectors. A test needs the others too, to describe them and to hold its answers to their contracts.
   */
  readonly tools: readonly StoredTool[];
  /** Null for a live run. */
  readonly test: SavedTestRules | null;
}
