import type { Observation, TriggerProgress } from "../../src/triggers/progress/choice.js";
import type { Progress, StreamEvidence } from "../../src/triggers/progress/stream.js";

export const stream: StreamEvidence = {
  automationId: "automation-1",
  sourceId: "inbox/claim",
  sourceClosureDigest: "closure-1",
  account: "account-1",
  destination: "https://upstream.test",
  format: "offset",
  contract: "contract-1",
  settingsDigest: "settings-1",
};
export const saved: Progress = { stream, revision: 7n, cursor: 500 };
export const helperChanged = { ...stream, sourceClosureDigest: "closure-2" };

/** Each field of the evidence but the closure, with what its change requires. */
export const requirements = [
  ["automationId", "clear"],
  ["sourceId", "clear"],
  ["account", "clear"],
  ["destination", "clear"],
  ["format", "choice"],
  ["contract", "choice"],
  ["settingsDigest", "choice"],
] as const;

export function triggerProgress(currentStream: StreamEvidence, progress = saved): TriggerProgress {
  return { live: "live-2", actionGeneration: 3n, progress, currentStream };
}

export function observe({ live, actionGeneration, progress, currentStream }: TriggerProgress): Observation {
  return { live, actionGeneration, cursorRevision: progress.revision, savedStream: progress.stream, currentStream };
}
