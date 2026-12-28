import type { Invocation } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";

import type { Artifact, Contract } from "./manifest.js";

/** A successful open transfers ownership of one execution to the engine. */
export interface TaskDriver {
  readonly versions: readonly number[];
  open(artifact: Artifact, contract: Contract, invocation: Invocation): Promise<Execution>;
  close(): Promise<void>;
}

export interface Execution {
  run(input: JsonObject): Promise<JsonObject>;
  /** The engine awaits disposal once, including after a failed run. */
  dispose(): Promise<void>;
}
