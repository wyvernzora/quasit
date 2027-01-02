import type { Contract, SchemaTier } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";
import type { Named } from "../link/members.js";

import type { CheckSubject } from "./subject.js";

/** What a tool takes and gives, without the name that it has in a set. */
export type Interface = Omit<Contract, "name">;

export interface KnownBuiltin extends Named {
  /** Absent where no task that is checked calls it. */
  readonly known?: Interface;
}

export interface ToolInterface extends Interface {
  /** As the connection's own server calls it. */
  readonly tool: string;
  readonly schemaTier?: SchemaTier;
}

export interface KnownConnection extends Pick<Named, "id"> {
  /** How its tools are known: from the server now, or from the same destination before. Null if they are not. */
  readonly basis: "listed" | "same destination" | null;
  /** Of those that the checked tasks call, the ones that the server has. */
  readonly tools: readonly ToolInterface[];
}

export interface TaskRecord {
  readonly id: ObjectId;
  /** The version as it is stored. */
  readonly authored: Uint8Array;
  /** What it was prepared to, as it is stored. Both are null where it was not. */
  readonly product: Uint8Array | null;
  readonly diagnostic: Uint8Array | null;
}

export interface CaseRecord {
  readonly id: string;
  readonly authored: Uint8Array;
}

/**
 * All that one check goes by, as its process is sent it. It holds no credential, and nothing in it says where the
 * server's database is.
 */
export interface CheckJob {
  readonly subject: CheckSubject;
  /** All that there are, also those that nothing calls. */
  readonly builtins: readonly KnownBuiltin[];
  readonly connections: readonly KnownConnection[];
  /** Those of `requiredTasks`. */
  readonly tasks: readonly TaskRecord[];
  /** Those of `requiredCases`. */
  readonly cases: readonly CaseRecord[];
}
