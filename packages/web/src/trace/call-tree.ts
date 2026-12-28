import type { Message, Mode, Outcome, Payload, RunEvent, TokenUsage } from "./events.js";

export type { Message, Mode, Outcome, Payload, RunEvent, TokenUsage, UsageCategory } from "./events.js";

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
  /** In a test run, the tool was bound without its connection. */
  unlisted?: true;
  /** A call to a tool that declared that it only reads. */
  readOnly?: true;
  /** `running` until it finishes, `unfinished` when the run is no longer running and the call never finished. */
  status: Outcome | "running" | "unfinished";
  input?: Payload;
  output?: Payload;
  error?: string;
  errorText?: string;
  startedAt: number;
  /** When the call was made, when it waited for a slot before it started. */
  queuedAt?: number;
  durationMs?: number;
  /** Where its finish comes among the trace's finishes, which the trace keeps in the order they happened. */
  finishOrder?: number;
  /** The usage the call itself reported, when it reported any. */
  usage?: TokenUsage;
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
  let finishes = 0;
  for (const event of events) {
    if (event.type === "started") {
      const {
        invocationId: id,
        parentId,
        name,
        driver,
        revision,
        mode,
        unlisted,
        readOnly,
        input,
        queuedAt,
        at,
      } = event;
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
      Object.assign(call, { ...(mode && { mode }), ...(unlisted && { unlisted }), ...(input && { input }) });
      if (readOnly) call.readOnly = readOnly;
      if (queuedAt !== undefined) call.queuedAt = queuedAt;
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
      const { output, error, errorText, usage } = event;
      Object.assign(call, { status: event.status, durationMs: event.at - call.startedAt, finishOrder: finishes++ });
      Object.assign(call, { ...(output && { output }), ...(error !== undefined && { error }) });
      Object.assign(call, { ...(errorText !== undefined && { errorText }), ...(usage && { usage }) });
    }
  }
  return roots;
}
