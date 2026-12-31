/** What a check is of: a saved snapshot, how much of it, and what else its answer depends on, each an opaque ID. */
export interface CheckTarget {
  readonly snapshotId: string;
  readonly scope: string;
  readonly contextId: string;
}

/** What is known of one target, and the problems last found for it. */
export interface Evidence {
  readonly status: "unchecked" | "pending" | "valid" | "invalid";
  readonly problems: readonly string[];
}

/** The last check begun, and what the last one answered had found until this one is answered too. */
export interface CheckState {
  readonly status: Evidence["status"];
  readonly found: { readonly target: CheckTarget; readonly problems: readonly string[] } | undefined;
  readonly attempt: { readonly requestId: string; readonly target: CheckTarget } | undefined;
}

export type CheckEvent =
  | { readonly type: "began"; readonly requestId: string; readonly target: CheckTarget }
  | {
      readonly type: "answered";
      readonly requestId: string;
      readonly target: CheckTarget;
      readonly problems: readonly string[];
    };

export const unchecked: CheckState = { status: "unchecked", found: undefined, attempt: undefined };

export function reduceCheck(state: CheckState, event: CheckEvent): CheckState {
  const { type, requestId, target } = event;
  if (type === "began") {
    return { ...state, status: "pending", attempt: { requestId, target } };
  }
  const { attempt, status } = state;
  if (status !== "pending" || attempt?.requestId !== requestId || !sameTarget(attempt.target, target)) {
    return state;
  }
  const { problems } = event;
  return { ...state, status: problems.length > 0 ? "invalid" : "valid", found: { target, problems } };
}

/** What is known of `target`, none being values that no snapshot holds, and never the problems of another target. */
export const evidenceFor = ({ status, found, attempt }: CheckState, target: CheckTarget | undefined): Evidence => ({
  status: target && attempt && sameTarget(attempt.target, target) ? status : "unchecked",
  problems: target && found && sameTarget(found.target, target) ? found.problems : [],
});

const sameTarget = (one: CheckTarget, other: CheckTarget) =>
  one.snapshotId === other.snapshotId && one.scope === other.scope && one.contextId === other.contextId;
