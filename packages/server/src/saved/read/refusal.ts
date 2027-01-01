import { codes, QuasitError } from "@quasit/core";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { SealedInputFailure } from "../../durable/history/input.js";
import { CheckRefusal } from "../check/read/refusal.js";

/**
 * Why a run is not proven or cannot be carried out. Each is of this run alone, and trying again does not help unless it
 * says so.
 */
export type RunDamage =
  | Exclude<SealedInputFailure, "unavailable">
  /** The argument names a key that the server does not have, which may have it again. */
  | "key_missing"
  /** The argument does not open as that of this run. */
  | "unreadable"
  /** What is sealed in the argument and what is kept beside the run are not the same. */
  | "selector_mismatch"
  /** It was not admitted as an action of the workflow that its argument names. */
  | "workflow_mismatch"
  /** What is stored of the saved versions is not what the run was admitted with. */
  | "selection_mismatch"
  /** A saved version or its evidence is gone or cannot be read. */
  | "damaged_record"
  /** Nothing was kept beside the run when it was queued, or it is gone. */
  | "not_admitted"
  /** It is of a workflow and does not occupy it, or does not any more, though it has not ended. */
  | "no_place"
  /** It was decided that the run goes, whatever is left of it. */
  | "deletion_planned"
  /** It reaches a task of a driver that this server does not carry out. */
  | "unknown_driver"
  /** It reaches a task that was prepared for what this server cannot open, which another one may. */
  | "unknown_abi"
  /** It may call a tool of the server's own that this server does not have, or has in another form. */
  | "other_tool"
  /** What started it has still to be decided on or taken over, which this server does not do yet. */
  | "undecided_start";

/** It says nothing of what is stored but the name of a selector. */
export class RunRefusal extends Error {
  override name = "RunRefusal";

  constructor(
    readonly damage: RunDamage,
    /** The first that differs, where one does. */
    readonly selector?: keyof RunSelectors,
  ) {
    super(selector === undefined ? damage : `${damage}: ${selector}`);
  }
}

/**
 * What a failure to read the saved versions of a run says of the run, or nothing for one that is not known to be of
 * what is stored.
 */
export function refusalIn(error: unknown): RunRefusal | undefined {
  if (error instanceof RunRefusal) {
    return error;
  }
  const isOfRecord = error instanceof QuasitError && error.code === codes.internal;
  return isOfRecord || error instanceof CheckRefusal ? new RunRefusal("damaged_record") : undefined;
}
