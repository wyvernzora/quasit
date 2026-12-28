import type { Plan } from "./run.js";

/**
 * Why the plan cannot be known yet: a read it needs is under way or failed, the contracts' first, and last the run
 * chosen to take the input and answers from, until they are taken, or whose answers a pinned target is sent, when
 * `pins` lack one.
 */
export function unread({ contracts, check, source }: Pick<Plan, "contracts" | "check" | "source">, pins: boolean) {
  return contractsWaits[contracts] ?? checkWaits[check] ?? runWait(source, pins);
}

const contractsWaits: Partial<Record<Plan["contracts"], string>> = {
  reading: "Reading the tools it may call.",
  failed: "The tools it may call could not be read.",
};

const checkWaits: Partial<Record<Plan["check"], string>> = {
  "draft reading": "Reading the draft.",
  "draft failed": "The draft could not be read.",
  "draft unsaved": "The draft could not be saved.",
  "draft saving": "Saving the draft.",
  reading: "Reading the check.",
  failed: "The check could not be read.",
};

function runWait(source: Plan["source"], pins: boolean) {
  if (source !== undefined || pins) {
    return source === "failed" ? "The run could not be read." : "Reading the run.";
  }
  return undefined;
}

/** The draft's failure the note says, whose way out is to try it again: none while the note says another wait. */
export const draftRetry = ({ contracts, check }: Pick<Plan, "contracts" | "check">) =>
  contracts === "read" && (check === "draft failed" || check === "draft unsaved") ? check : undefined;
