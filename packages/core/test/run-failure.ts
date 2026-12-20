import { RunError, type RunResult } from "@quasit/core";

export async function failure(task: Promise<RunResult>) {
  try {
    await task;
  } catch (error) {
    if (error instanceof RunError) return error;
    throw error;
  }
  throw new Error("Expected a failed run");
}
