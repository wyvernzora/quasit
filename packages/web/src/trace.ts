/** A recorded value, or a mark that the capture policy hid it. */
export interface Payload {
  readonly value?: unknown;
  readonly redacted?: true;
  readonly redactedPaths?: readonly (readonly string[])[];
}

export type Outcome = "succeeded" | "failed" | "cancelled";
export type Mode = "pinned" | "mocked" | "live" | "refused";

/** One message of an inference task's conversation, as the run history records it. */
export type Message = Readonly<Record<string, unknown>> & { readonly role: string };

/** The events of a run's trace that the page reads, as `GET /runs/<runId>` answers them. */
export type RunEvent = { readonly at: number } & (
  | {
      readonly type: "started";
      readonly invocationId: string;
      readonly parentId?: string;
      readonly name: string;
      readonly driver: string;
      readonly revision?: string;
      readonly mode?: Mode;
      readonly input?: Payload;
    }
  | {
      readonly type: "finished";
      readonly invocationId: string;
      readonly status: Outcome;
      readonly output?: Payload;
      readonly error?: string;
      readonly errorText?: string;
    }
  | { readonly type: "message"; readonly invocationId: string; readonly message: Message }
  | { readonly type: "retry"; readonly invocationId: string; readonly reason: string }
  | { readonly type: "ended"; readonly status: Outcome; readonly error?: string }
);

/** One call of a run with the calls it made, in the order they started. */
export interface Call {
  id: string;
  /** The target: a task's name or a tool's. */
  name: string;
  driver: string;
  /** Whether the target is a task, which the trace says by recording its revision. */
  task: boolean;
  /** In a test run, how the call was answered. A task call that ran has none. */
  mode?: Mode;
  /** `running` until it finishes, `unfinished` when the run is no longer running and the call never finished. */
  status: Outcome | "running" | "unfinished";
  input?: Payload;
  output?: Payload;
  error?: string;
  errorText?: string;
  startedAt: number;
  durationMs?: number;
  messages: Message[];
  retries: string[];
  children: Call[];
}

/**
 * The calls a trace's events record, each under the call that made it. A start seen twice keeps the first. A call
 * without its finish is running only while `run`, the run's status, is: a run that was interrupted records no end.
 * An event of a type this page does not know is skipped.
 */
export function callTree(events: readonly RunEvent[], run: string): Call[] {
  const roots: Call[] = [];
  const calls = new Map<string, Call>();
  const status = run === "running" ? "running" : "unfinished";
  for (const event of events) {
    if (event.type === "started") {
      const { invocationId: id, parentId, name, driver, revision, mode, input, at } = event;
      if (calls.has(id)) continue;
      const call: Call = {
        id,
        name,
        driver,
        task: revision !== undefined,
        status,
        startedAt: at,
        messages: [],
        retries: [],
        children: [],
      };
      Object.assign(call, { ...(mode && { mode }), ...(input && { input }) });
      calls.set(id, call);
      const parent = parentId === undefined ? undefined : calls.get(parentId);
      (parent ? parent.children : roots).push(call);
      continue;
    }
    if (event.type !== "message" && event.type !== "retry" && event.type !== "finished") continue;
    const call = calls.get(event.invocationId);
    if (!call) continue;
    if (event.type === "message") call.messages.push(event.message);
    else if (event.type === "retry") call.retries.push(event.reason);
    else {
      const { output, error, errorText } = event;
      Object.assign(call, { status: event.status, durationMs: event.at - call.startedAt });
      Object.assign(call, { ...(output && { output }), ...(error !== undefined && { error }) });
      if (errorText !== undefined) call.errorText = errorText;
    }
  }
  return roots;
}
