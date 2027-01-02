import type { Digest, ObjectId, VersionId } from "../identity/ids.js";

import type { LinkedBinding } from "./target.js";

/** A thing that a link can lead to, under its name in this set. */
export interface Named {
  readonly id: ObjectId;
  readonly name: string;
}

/** What linking needs of a task, before anything is prepared from it. */
export interface LinkableTask extends Named {
  readonly version: VersionId;
}

export interface LinkedTask extends LinkableTask {
  /** The digest of what was prepared from it for the driver. */
  readonly product: Digest;
  readonly tools: readonly LinkedBinding[];
  readonly authored: Digest;
}

/** Everything that is selected together, so that every name means one thing. */
interface Members<Task> {
  readonly tasks: readonly Task[];
  readonly builtins: readonly Named[];
  readonly connections: readonly Named[];
}

export type LinkableSet = Members<LinkableTask>;
export type LinkedSet = Members<LinkedTask>;
