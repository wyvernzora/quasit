import type { Artifact, Contract } from "./cell.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";

/** A successful open transfers ownership of one execution to the supervisor. */
export interface CellRuntime {
  readonly versions: readonly number[];
  open(artifact: Artifact, contract: Contract, invocation: Invocation): Promise<Execution>;
  close(): Promise<void>;
}

export interface Execution {
  run(input: JsonObject): Promise<JsonObject>;
  /** The supervisor awaits disposal once, including after a failed run. */
  dispose(): Promise<void>;
}
