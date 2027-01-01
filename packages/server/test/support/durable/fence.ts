import { runAttempts } from "../../../dist/durable/cancellation/attempts.js";

/** The gate of a run that a test closes and decides, with the fence of an attempt at it. */
export function fenced(runId = "one") {
  const attempts = runAttempts();
  const { fence } = attempts.register(runId);
  return {
    fence,
    close: () => attempts.closeGate(runId),
    decide: (resolution: "confirmed" | "lost" = "confirmed") => {
      attempts.decide({ runId, resolution });
    },
  };
}
