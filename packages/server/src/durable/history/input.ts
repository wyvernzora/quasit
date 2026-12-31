import type { WorkflowStatus } from "@dbos-inc/dbos-sdk";

import { digestOf } from "../admission/catalog.js";
import { metadataOfRuns, type RunLibrary } from "../records.js";

/** A run as it was admitted. Whoever asks may read it, which is not checked here. */
export interface AdmittedRun {
  readonly id: string;
  /** The epoch the run was admitted in, which can be older than that of this process. */
  readonly epoch: string;
  /** The SHA-256 of the UTF-8 of its sealed argument, in lowercase hex. */
  readonly digest: string;
}

/** Why there is no sealed argument. Nothing that is stored is in it. */
export type SealedInputFailure =
  /** Too many reads are under way, or the query failed or took too long. It says nothing of the run. */
  | "unavailable"
  /** The library has no such run. */
  | "missing_status"
  /** The library answered more than one run, or another than the one asked for. */
  | "wrong_scope"
  | "missing_input"
  /** The input is not one string argument. */
  | "invalid_shape"
  | "digest_mismatch";

export type SealedInput = { readonly sealed: string } | { readonly failure: SealedInputFailure };

export interface SealedInputLimits {
  /** How many queries may be under way at once. A positive integer. */
  readonly maxConcurrent: number;
  /** How long a caller waits for its query. A positive number that a timer can hold. */
  readonly timeoutMs: number;
}

/**
 * What reads the string a run was admitted with, still sealed. Not for the body of a workflow, where the library would
 * record the read as a step. A read keeps its place until the library's call has settled, also when its caller has given
 * up. The library puts no time limit on a read by ID, so the sessions of its database must have a statement timeout.
 * That bounds one query only: the library repeats one whose connection was lost, without end and after pauses that grow
 * from about a second to about a minute, and the place stays taken all the while.
 */
export function sealedInputReader(
  library: Pick<RunLibrary, "listWorkflows">,
  { maxConcurrent, timeoutMs }: SealedInputLimits,
) {
  let underWay = 0;
  const list = async ({ id, epoch }: AdmittedRun) => {
    underWay += 1;
    try {
      return await library.listWorkflows({
        ...metadataOfRuns,
        loadInput: true,
        workflowIDs: [id],
        applicationVersion: epoch,
      });
    } finally {
      underWay -= 1;
    }
  };
  return async (run: AdmittedRun): Promise<SealedInput> => {
    const runs = underWay < maxConcurrent ? await answerWithin(list(run), timeoutMs) : undefined;
    return runs ? sealedInputOf(runs, run) : { failure: "unavailable" };
  };
}

/** Undefined if the answer is late or an error, which can quote what the database holds. */
async function answerWithin<T>(answer: Promise<T>, timeoutMs: number) {
  const late = Promise.withResolvers<undefined>();
  const timer = setTimeout(late.resolve, timeoutMs, undefined);
  try {
    return await Promise.race([answer, late.promise]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function sealedInputOf(runs: readonly WorkflowStatus[], admitted: AdmittedRun): SealedInput {
  const [run] = runs;
  if (!run) {
    return { failure: "missing_status" };
  }
  if (runs.length > 1 || !isAdmitted(run, admitted)) {
    return { failure: "wrong_scope" };
  }
  return verified(run.input, admitted.digest);
}

/** The library's own filter also lets a run pass that names no application. */
const isAdmitted = (run: WorkflowStatus, { id, epoch }: AdmittedRun) =>
  run.workflowID === id &&
  run.applicationVersion === epoch &&
  run.applicationName === metadataOfRuns.applicationName &&
  run.workflowName === metadataOfRuns.workflowName;

/** The library answers a text that it cannot decode as it is stored, so the input need not be an array. */
function verified(input: unknown, digest: string): SealedInput {
  if (input === undefined || input === null) {
    return { failure: "missing_input" };
  }
  const sealed: unknown = Array.isArray(input) && input.length === 1 ? input[0] : undefined;
  if (typeof sealed !== "string") {
    return { failure: "invalid_shape" };
  }
  return digestOf(sealed) === digest ? { sealed } : { failure: "digest_mismatch" };
}
