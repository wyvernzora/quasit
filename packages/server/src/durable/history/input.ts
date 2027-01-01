import type { WorkflowStatus } from "@dbos-inc/dbos-sdk";

import { digestOf } from "../admission/catalog.js";
import { metadataOfRuns, type RunLibrary } from "../records.js";

import { boundedReads, type ReadLimits } from "./bounded-reads.js";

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

/**
 * What reads the string a run was admitted with, still sealed. Not for the body of a workflow, where the library would
 * record the read as a step. A read keeps its place until the library's call has settled, also when its caller has given
 * up. The library puts no time limit on a read by ID, so the sessions of its database must have a statement timeout.
 * That bounds one query only: the library repeats one whose connection was lost, without end and after pauses that grow
 * from about a second to about a minute, and the place stays taken all the while.
 */
export function sealedInputReader(library: Pick<RunLibrary, "listWorkflows">, limits: ReadLimits) {
  const bounded = boundedReads(limits);
  return async (run: AdmittedRun): Promise<SealedInput> => {
    const list = () =>
      library.listWorkflows({
        ...metadataOfRuns,
        loadInput: true,
        workflowIDs: [run.id],
        applicationVersion: run.epoch,
      });
    const runs = await bounded(list);
    return runs ? sealedInputOf(runs, run) : { failure: "unavailable" };
  };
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

function verified(input: unknown, digest: string): SealedInput {
  const given = soleArgument(input);
  return "failure" in given || digestOf(given.sealed) === digest ? given : { failure: "digest_mismatch" };
}

/**
 * The one string among the arguments of a run, whether they were read or the run was given them. Of a text that the
 * library cannot decode it answers the text as it is stored, so the input need not be an array.
 */
export function soleArgument(
  input: unknown,
): { readonly sealed: string } | { readonly failure: "missing_input" | "invalid_shape" } {
  if (input === undefined || input === null) {
    return { failure: "missing_input" };
  }
  const sealed: unknown = Array.isArray(input) && input.length === 1 ? input[0] : undefined;
  return typeof sealed === "string" ? { sealed } : { failure: "invalid_shape" };
}
