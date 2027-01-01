import { codes, QuasitError } from "@quasit/core";

import type { runTraceReader } from "../../durable/history/inspect/read.js";
import type { Queryable } from "../../store/queryable.js";
import { admissionOf } from "../../store/saved/admitted/runs.js";
import { type ArgumentSources, requireArgument } from "../read/argument.js";
import { readCase } from "../read/case.js";
import type { SavedRunAdmission } from "../read/reader.js";
import { RunRefusal } from "../read/refusal.js";

import { type ProvenTest, type Verdict, verdictOf } from "./verdict.js";

/**
 * What the tests of saved cases are read with. Each read has to end by a limit of its own. One that finds no free place
 * is refused, so the review has the readers of its sources to itself and does not wait for who looks at runs.
 */
export interface TestSources extends ArgumentSources {
  readonly db: Queryable;
  readonly readTrace: ReturnType<typeof runTraceReader>;
}

const unread = (code: "busy" | "unavailable") => new QuasitError(codes[code], "A test could not be read");

/** The test, with what was sealed when it was admitted. What is kept beside the run in the clear is held to that. */
async function provenTest(sources: TestSources, admission: SavedRunAdmission): Promise<ProvenTest> {
  await requireArgument(sources, admission);
  const { selectors } = admission;
  const given = await readCase(sources.db, selectors);
  if (!given) {
    throw new RunRefusal("selection_mismatch", "basis");
  }
  return { selectors, case: given };
}

async function traceOfTest({ readTrace }: TestSources, { id, selectors }: SavedRunAdmission, signal?: AbortSignal) {
  // Whoever asks for the verdict was allowed to, which is not for the steps to decide.
  const answer = await readTrace({ id, epoch: selectors.epoch }, () => Promise.resolve(true), signal);
  if (!("failure" in answer)) {
    return answer.trace;
  }
  switch (answer.failure) {
    case "busy":
      throw unread("busy");
    case "denied":
    case "unavailable":
      throw unread("unavailable");
    case "damaged":
      throw new RunRefusal("unreadable");
    default:
      throw new RunRefusal(answer.failure);
  }
}

/**
 * A test of a saved case with its verdict, by what is stored. Rejects with a refusal, as `refusalIn` knows it, if what
 * is there is not that of this test or if the run goes meanwhile. Any other rejection says nothing of it.
 */
export async function testedCase(
  sources: TestSources,
  admission: SavedRunAdmission,
  signal?: AbortSignal,
): Promise<ProvenTest & { readonly verdict: Verdict }> {
  const test = await provenTest(sources, admission);
  const trace = await traceOfTest(sources, admission, signal);
  const isKept = (await admissionOf(sources.db, admission.id))?.isDeletionPlanned === false;
  if (!isKept) {
    throw new RunRefusal("missing_status");
  }
  return { ...test, verdict: verdictOf(test, trace) };
}
