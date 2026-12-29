import { canonical } from "./canonical.js";
import type { Case, JsonObject } from "./file.js";

/** An event of a run's trace, as far as a verdict reads it. */
interface TraceEvent {
  readonly type: string;
  readonly invocationId?: string;
  readonly name?: string;
  readonly status?: string;
  readonly output?: { readonly value?: JsonObject };
  readonly error?: string;
}

/** A run that has ended, with its trace, as `GET /runs/<runId>` answers it. */
export interface EndedRun {
  readonly run: { readonly status: string };
  readonly events: readonly TraceEvent[];
}

/**
 * What a run gave in place of what its case expects: its root output, none when the trace records none, or the code it
 * failed with, its status without one, and the target of the first call below the root that failed.
 */
export type CaseGot =
  { readonly output: JsonObject | undefined } | { readonly error: string; readonly target: string | undefined };

export type CaseVerdict = { readonly status: "passed" } | { readonly status: "failed"; readonly got: CaseGot };

/**
 * Whether the run that replayed a case passes it: it succeeded and, when the case has `expect`, its root output equals
 * that as the engine compares inputs.
 */
export function caseVerdict({ expect }: Pick<Case, "expect">, { run, events }: EndedRun): CaseVerdict {
  const root = events.find(event => event.type === "started")?.invocationId;
  if (run.status !== "succeeded") {
    return { status: "failed", got: failure(run.status, events, root) };
  }
  if (expect === undefined) {
    return { status: "passed" };
  }
  const output = events.find(event => event.type === "finished" && event.invocationId === root)?.output?.value;
  const same = output !== undefined && canonical(output) === canonical(expect);
  return same ? { status: "passed" } : { status: "failed", got: { output } };
}

function failure(status: string, events: readonly TraceEvent[], root: string | undefined) {
  const failed = events.find(
    event => event.type === "finished" && event.status === "failed" && event.invocationId !== root,
  );
  const target =
    failed && events.find(event => event.type === "started" && event.invocationId === failed.invocationId)?.name;
  return { error: events.find(event => event.type === "ended")?.error ?? status, target };
}
