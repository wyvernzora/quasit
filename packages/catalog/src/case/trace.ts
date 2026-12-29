import type { JsonObject } from "./file.js";

/** What a call was given or answered with, as a trace records it: no `value` when it was redacted. */
interface Payload {
  readonly value?: JsonObject;
}

/** An event of a run's trace, as far as a verdict or a recorded case reads it. */
export interface TraceEvent {
  readonly type: string;
  readonly invocationId?: string;
  readonly parentId?: string;
  readonly name?: string;
  readonly driver?: string;
  readonly revision?: string;
  readonly mode?: string;
  readonly status?: string;
  readonly input?: Payload;
  readonly output?: Payload;
  readonly error?: string;
}

/** A run that has ended, with its trace, as `GET /runs/<runId>` answers it. */
export interface EndedRun {
  readonly run: { readonly status: string };
  readonly events: readonly TraceEvent[];
  /** The end of the trace was lost. */
  readonly incompleteTail?: boolean;
}
