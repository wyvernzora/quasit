import type { Digest, ObjectId, VersionId } from "../identity/ids.js";

import type { LinkedBinding } from "./target.js";

/** A thing that a link can lead to, with what it is called. */
export interface Named {
  readonly id: ObjectId;
  readonly name: string;
}

/** What linking needs of a task. */
export interface LinkedTask {
  readonly id: ObjectId;
  readonly version: VersionId;
  /** The digest of what was prepared from it for the driver. */
  readonly product: Digest;
  readonly tools: readonly LinkedBinding[];
  readonly authored: Digest;
}

/** Everything that is selected together. */
export interface LinkedSet {
  readonly tasks: readonly LinkedTask[];
  readonly builtins: readonly Named[];
  readonly connections: readonly Pick<Named, "id">[];
}
