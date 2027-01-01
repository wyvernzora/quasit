import { admissionOf } from "../../store/saved/admitted/runs.js";
import { refusalIn } from "../read/refusal.js";

import { testedCase, type TestSources } from "./prove.js";

/** What is told of one test, or why nothing is. Nothing that is stored is in the reason. */
export type TestResult =
  /** It was given its input and its answers, so there is no case to hold it to. */
  | { readonly state: "exploratory" }
  | ({ readonly state: "tested" } & Awaited<ReturnType<typeof testedCase>>)
  /** There is no such run, it goes, or it is no test. Which of these is not told. */
  | { readonly failure: "missing_status" }
  | { readonly failure: "damaged" };

const missing = { failure: "missing_status" } as const;

async function resultOf(sources: TestSources, runId: string, signal: AbortSignal): Promise<TestResult> {
  const admission = await admissionOf(sources.db, runId);
  if (!admission || admission.isDeletionPlanned || admission.selectors.basis.kind === "live") {
    return missing;
  }
  return admission.selectors.basis.case
    ? { state: "tested", ...(await testedCase(sources, admission, signal)) }
    : { state: "exploratory" };
}

/** What reads what a test shows. Whoever asks may see the run, which is not checked here. */
export const testResultReader = (sources: TestSources) => (runId: string, signal: AbortSignal) =>
  resultOf(sources, runId, signal).catch((error: unknown): TestResult => {
    const refusal = refusalIn(error);
    if (!refusal) {
      throw error;
    }
    // Its rows can have been deleted since it was looked up.
    return refusal.damage === "missing_status" ? missing : { failure: "damaged" };
  });
