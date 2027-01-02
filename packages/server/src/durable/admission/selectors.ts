import { isDeepStrictEqual } from "node:util";

import type { RunOrigin } from "@quasit/core";

import type { Digest, ObjectId, VersionId } from "../../saved/identity/ids.js";
import type { Target } from "../../saved/link/target.js";

/** One tool of a task, as it was bound when the run was admitted. */
export interface SelectedBinding {
  readonly alias: string;
  /** The exact thing that the link leads to. */
  readonly target: Target;
  /** What the target was called then, for people. Only a tool of the server's own is bound by it. */
  readonly name: string;
  /**
   * Whether the run may call it. No run is admitted with a tool that the settings or the policy refuse, so this is false
   * only for what a test did not ask to call.
   */
  readonly allowed: boolean;
}

/** One task that the run can reach, in the version that it was admitted with. */
export interface SelectedTask {
  readonly id: ObjectId;
  readonly version: VersionId;
  /** What the task was called then, for people. */
  readonly name: string;
  readonly driver: string;
  /** `taskDigest` of what its author wrote. */
  readonly authored: Digest;
  /** What the version was prepared for, and so what can open its product. */
  readonly abi: string;
  /** Of the product's bytes, which hold the code or the prompt, the contract and the options. */
  readonly product: Digest;
  /** In the order in which the task has its tools. */
  readonly bindings: readonly SelectedBinding[];
}

export interface SelectedCase {
  readonly id: string;
  /** The task that owns it, which is the root of the run. */
  readonly taskId: ObjectId;
  readonly version: VersionId;
  /** `caseDigest` of its bytes. */
  readonly digest: Digest;
}

/** What the run was admitted by. */
export type AdmissionBasis =
  | { readonly kind: "live"; readonly activationId: string }
  | {
      readonly kind: "test";
      /** Of what the test may really do, and of the answers that it is given. */
      readonly permissions: Digest;
      readonly fixtures: Digest;
      readonly case: SelectedCase | null;
    };

/**
 * What an admission selected of the saved versions. It is sealed in the run's input and kept beside the run in the
 * clear, and the two have to agree. It is JSON data without an absent member, so that it reads back as it was, and it
 * holds nothing that an author wrote but names and aliases.
 */
export interface RunSelectors {
  /**
   * Another number for each form that differs in any member, here or further in. A member is never added to a form that
   * is stored: older runs do not have it, and would pass for damaged.
   */
  readonly form: 1;
  /** The engine's epoch that the run was admitted in, which is its own also once the server has another. */
  readonly epoch: string;
  readonly origin: RunOrigin;
  readonly basis: AdmissionBasis;
  readonly settings: { readonly id: string; readonly digest: string };
  readonly snapshot: { readonly id: string; readonly membershipDigest: Digest };
  /**
   * The evidence that the selection was checked. Whoever can write its row can also write a checksum that fits, but not
   * one that fits the sealed selectors.
   */
  readonly validation: { readonly id: string; readonly checksum: Digest };
  readonly root: ObjectId;
  /** All that the run can reach, the root first and then each in the order in which a binding first leads to it. */
  readonly tasks: readonly SelectedTask[];
}

const members: Readonly<Record<keyof RunSelectors, true>> = {
  form: true,
  epoch: true,
  origin: true,
  basis: true,
  settings: true,
  snapshot: true,
  validation: true,
  root: true,
  tasks: true,
};

const hasOthers = (selectors: RunSelectors) => Object.keys(selectors).some(name => !Object.hasOwn(members, name));

/**
 * The first selector that is not the same in both, or nothing if all are. What was read from storage can have a member
 * that this form does not, whose name is not told.
 */
export function differingSelector(one: RunSelectors, other: RunSelectors): keyof RunSelectors | undefined {
  if (hasOthers(one) || hasOthers(other)) {
    return "form";
  }
  return (Object.keys(members) as (keyof RunSelectors)[]).find(name => !isDeepStrictEqual(one[name], other[name]));
}
