import {
  missingEvidence,
  type Progress,
  type Reuse,
  reuseProgress,
  sameEvidence,
  type StreamEvidence,
} from "./stream.js";

/** What a poll was reserved under, or what an operator was shown. */
export interface Observation {
  /** The activation that was live. */
  readonly live: string;
  readonly actionGeneration: bigint;
  readonly cursorRevision: bigint;
  readonly savedStream: StreamEvidence;
  readonly currentStream: StreamEvidence;
}

export interface TriggerProgress {
  readonly live: string;
  readonly actionGeneration: bigint;
  readonly progress: Progress;
  readonly currentStream: StreamEvidence;
}

/** An operator's choice about saved progress, with the state it was made about. */
export type Confirmation =
  | { readonly choice: "clear"; readonly observed: Observation }
  | {
      readonly choice: "keep";
      readonly observed: Observation;
      readonly authorized: boolean;
      /** Whether the current source was attested to read the cursors of the saved stream. */
      readonly attestedCompatible: boolean;
    };

export type Chosen =
  | { readonly kind: "chosen"; readonly progress: Progress }
  | {
      readonly kind: "refused";
      readonly reason: "stale" | "unproven" | "clear required" | "unauthorized" | "unattested";
    };

/** Whether nothing changed since the observation. A poll asks again before it hands its batch to the target. */
export function stillCurrent(observed: Observation, now: TriggerProgress) {
  return (
    observed.live === now.live &&
    observed.actionGeneration === now.actionGeneration &&
    observed.cursorRevision === now.progress.revision &&
    sameEvidence(observed.savedStream, now.progress.stream) &&
    sameEvidence(observed.currentStream, now.currentStream)
  );
}

type Questioned = Extract<Reuse, { readonly kind: "unproven" | "changed" }>;

function keepRefusal(confirmation: Confirmation & { choice: "keep" }, reuse: Questioned) {
  if (reuse.kind === "unproven") {
    return "unproven";
  }
  if (reuse.requires === "clear") {
    return "clear required";
  }
  if (!confirmation.authorized) {
    return "unauthorized";
  }
  return confirmation.attestedCompatible ? undefined : "unattested";
}

function refusal(confirmation: Confirmation, now: TriggerProgress) {
  if (!stillCurrent(confirmation.observed, now)) {
    return "stale";
  }
  const reuse = reuseProgress(now.progress, now.currentStream);
  if (reuse.kind !== "unproven" && reuse.kind !== "changed") {
    // The next poll goes on by itself, so there is nothing to choose.
    return "stale";
  }
  if (confirmation.choice === "keep") {
    return keepRefusal(confirmation, reuse);
  }
  // Clearing needs no proof of the stream it leaves, only of the one it binds.
  return missingEvidence(now.currentStream).length > 0 ? "unproven" : undefined;
}

/** Bind the progress to the current stream as the operator chose, without its cursor or with it. */
export function chooseProgress(confirmation: Confirmation, now: TriggerProgress): Chosen {
  const reason = refusal(confirmation, now);
  if (reason) {
    return { kind: "refused", reason };
  }
  const bound = { stream: now.currentStream, revision: now.progress.revision + 1n };
  const { cursor } = now.progress;
  const kept = confirmation.choice === "keep" && cursor !== undefined;
  return { kind: "chosen", progress: kept ? { ...bound, cursor } : bound };
}
