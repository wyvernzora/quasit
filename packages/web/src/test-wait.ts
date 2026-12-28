import type { Plan } from "./test-run.js";

/**
 * Why the plan cannot be known yet: a read it needs is under way or failed, the contracts' first, and last the run
 * chosen to take the input and answers from, until they are taken, or whose answers a pinned target is sent, when
 * `pins` lack one.
 */
export function unread({ contracts, check, source }: Pick<Plan, "contracts" | "check" | "source">, pins: boolean) {
  if (contracts === "reading") return "Reading the tools it may call.";
  if (contracts === "failed") return "The tools it may call could not be read.";
  if (check === "reading") return "Reading the check.";
  if (check === "failed") return "The check could not be read.";
  if (source !== undefined || pins) return source === "failed" ? "The run could not be read." : "Reading the run.";
  return undefined;
}
