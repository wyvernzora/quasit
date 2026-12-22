import type { JsonObject } from "./json.js";

/** Both tasks and host operations expose an object-to-object JSON contract. */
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
  /** Values fixed for every call through this alias. The caller sees the target's input without them. */
  readonly with?: JsonObject;
}

export interface TaskLimits {
  timeoutMs: number;
  maxDepth: number;
  maxConcurrency: number;
  maxToolCalls: number;
  maxModelRequests: number;
  maxTokens: number;
  maxBytes: number;
}

/**
 * Start the declaring task from `source`. The host decides which sources need `every`: a task source is polled every
 * `every` seconds and the declaring task starts with the items a poll returns.
 */
export interface Trigger {
  /** Tells apart triggers of one workflow that share a source. */
  readonly id?: string;
  readonly source: string;
  readonly every?: number;
  /** The settings passed to every poll. */
  readonly with: JsonObject;
  /** Poll while a run this trigger started is still active. */
  readonly overlap: boolean;
}

export interface TaskManifest extends Contract {
  readonly driver: string;
  readonly tools?: readonly ToolBinding[];
  readonly limits?: Readonly<Partial<TaskLimits>>;
  readonly triggers?: readonly Trigger[];
}

/** Only the driver registered for this manifest interprets the prepared payload. */
export interface Artifact {
  readonly version: number;
  readonly payload: JsonObject;
}

/** How one driver's tasks are written on disk. A catalog reads them through it without knowing the driver. */
export interface TaskFormat {
  /** The implementation file beside the manifest, such as "task.ts". */
  readonly file: string;
  /** Manifest keys this driver adds to the common ones. */
  readonly keys?: readonly string[];
  /** Check those keys before the file is read, then turn its text into the artifact the driver opens. */
  prepare(options: JsonObject): (source: string) => Artifact;
}

/** Change the revision ID whenever either the manifest or the artifact changes. */
export interface TaskRevision {
  readonly revision: string;
  readonly manifest: TaskManifest;
  readonly artifact: Artifact;
}
