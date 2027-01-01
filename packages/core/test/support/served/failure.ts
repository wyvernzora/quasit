import { RunError, type RunResult } from "@quasit/core";

export async function failure(running: Promise<RunResult>) {
  try {
    await running;
  } catch (error) {
    if (error instanceof RunError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected a failed run");
}
