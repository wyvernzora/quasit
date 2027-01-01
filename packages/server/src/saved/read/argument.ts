import { codes, QuasitError } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import { differingSelector, type RunSelectors } from "../../durable/admission/selectors.js";
import type { AdmittedRun, SealedInput } from "../../durable/history/input.js";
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

/** What the sealed argument of a run is read with. */
export interface ArgumentSources {
  /** A `sealedInputReader`. It must end by a limit of its own. */
  readonly sealedInput: (run: AdmittedRun) => Promise<SealedInput>;
  readonly open: OpenSelectors;
}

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

/** Rejects unless the sealed argument of the run is the one that was admitted, and selects the same. */
export async function requireArgument(
  { sealedInput, open }: ArgumentSources,
  admission: AdmittedSelection & { readonly id: string },
) {
  const { id, digest, selectors } = admission;
  const argument = await sealedInput({ id, epoch: selectors.epoch, digest });
  if ("failure" in argument) {
    const { failure } = argument;
    // Such an error says nothing of the run.
    throw failure === "unavailable"
      ? new QuasitError(codes.unavailable, "The argument of a run was not read")
      : new RunRefusal(failure);
  }
  requireAdmitted(await openedArgument(id, argument.sealed, open), admission);
}
