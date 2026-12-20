import type { JsonObject } from "./json.js";

/** Both cells and host operations expose an object-to-object JSON contract. */
export interface Contract {
  readonly name: string;
  readonly description: string;
  readonly input: JsonObject;
  readonly output: JsonObject;
}

/** A local name requests access to a target. The host still decides whether to grant it. */
export interface ToolBinding {
  readonly alias: string;
  readonly target: string;
  readonly revision?: string;
  /** When supplied, a replacement must preserve both schemas. */
  readonly expected?: Pick<Contract, "input" | "output">;
}

export interface CellLimits {
  timeoutMs: number;
  maxDepth: number;
  maxConcurrency: number;
  maxToolCalls: number;
  maxModelRequests: number;
  maxTokens: number;
  maxBytes: number;
}

export interface CellManifest extends Contract {
  readonly runtime: string;
  readonly tools?: readonly ToolBinding[];
  readonly limits?: Readonly<Partial<CellLimits>>;
}

/** Only the runtime registered for this manifest interprets the prepared payload. */
export interface Artifact {
  readonly version: number;
  readonly payload: JsonObject;
}

/** Change the revision ID whenever either the manifest or the artifact changes. */
export interface CellRevision {
  readonly revision: string;
  readonly manifest: CellManifest;
  readonly artifact: Artifact;
}
