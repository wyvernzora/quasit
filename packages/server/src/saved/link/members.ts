import type { Digest, ObjectId, VersionId } from "../identity/ids.js";

import type { LinkedBinding, ProposedBinding } from "./target.js";

/** A thing that a link can lead to, under its name in this set. */
export interface Named {
  readonly id: ObjectId;
  readonly name: string;
}

/** What linking needs of a task, before anything is prepared from it. One whose links stay needs no tools here. */
export interface LinkableTask extends Named {
  readonly version: VersionId;
  readonly tools?: readonly ProposedBinding[];
}

export interface ProposedTask extends LinkableTask {
  /** The exact bytes that the author wrote, part by part. */
  readonly parts: readonly Uint8Array[];
  /** The digest of what was prepared from them for the driver. */
  readonly product: Digest;
  readonly tools: readonly ProposedBinding[];
}

export interface LinkedTask extends ProposedTask {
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
/** A linked set is a proposed one too, in which every link is retained. */
export type ProposedSet = Members<ProposedTask>;
export type LinkedSet = Members<LinkedTask>;
