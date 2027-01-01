import { digestOf } from "../../durable/admission/catalog.js";
import { differingSelector, type RunSelectors } from "../../durable/admission/selectors.js";
import { soleArgument } from "../../durable/history/input.js";
import { RecordRefusal, refusalCodes } from "../../durable/refusal.js";

import { RunRefusal } from "./refusal.js";

/** What an admission keeps beside a run that it queued, in the clear. */
export interface AdmittedSelection {
  /** The SHA-256 of the UTF-8 of the run's sealed argument, in lowercase hex. */
  readonly digest: string;
  readonly selectors: RunSelectors;
}

/**
 * Opens the sealed argument of the run of this ID, and of no other, without reading anything. It fails with a
 * `RecordRefusal` for one that does not open.
 */
export type OpenSelectors = (id: string, sealed: string) => Promise<RunSelectors>;

/** What an argument says by itself, with the digest to hold to that of the admission. */
export async function openedArgument(id: string, sealed: string, open: OpenSelectors): Promise<AdmittedSelection> {
  try {
    return { digest: digestOf(sealed), selectors: await open(id, sealed) };
  } catch (error) {
    if (error instanceof RecordRefusal) {
      throw new RunRefusal(error.code === refusalCodes.keyMissing ? "key_missing" : "unreadable");
    }
    throw error;
  }
}

/**
 * For the body of a run: what it was given, of which `given` has to be all arguments. The body itself is handed one,
 * and is not told of any others, so whoever registers it has to count them before. This reads nothing, so it takes no
 * step of the run's journal. Hold it to the admission with `requireAdmitted` before anything is done by it, once that
 * is read.
 */
export async function suppliedArgument(id: string, given: readonly unknown[], open: OpenSelectors) {
  const argument = soleArgument(given);
  if ("failure" in argument) {
    throw new RunRefusal(argument.failure);
  }
  return openedArgument(id, argument.sealed, open);
}

/** Rejects an argument that is not the one that was admitted. */
export function requireAdmitted(opened: AdmittedSelection, admitted: AdmittedSelection) {
  if (opened.digest !== admitted.digest) {
    throw new RunRefusal("digest_mismatch");
  }
  const differing = differingSelector(opened.selectors, admitted.selectors);
  if (differing !== undefined) {
    throw new RunRefusal("selector_mismatch", differing);
  }
}
