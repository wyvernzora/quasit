import type { Message, Mode, Outcome, Payload, RunEvent, TokenUsage } from "./events.js";
import { finish, type OfCall, type Started, startedCall } from "./call-records.js";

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

interface Tree {
  readonly roots: Call[];
  readonly calls: Map<string, Call>;
  readonly status: Call["status"];
  finishes: number;
}

function addStarted(tree: Tree, event: Started) {
  if (tree.calls.has(event.invocationId)) {
    return;
  }
  const call = startedCall(event, tree.status);
  tree.calls.set(call.id, call);
  const parent = event.parentId === undefined ? undefined : tree.calls.get(event.parentId);
  (parent ? parent.children : tree.roots).push(call);
}

function addToCall(tree: Tree, event: OfCall) {
  const call = tree.calls.get(event.invocationId);
  if (!call) {
    return;
  }
  if (event.type === "message") {
    call.messages.push(event.message);
  } else if (event.type === "retry") {
    call.retries.push(event.reason);
  } else {
    finish(call, event, tree.finishes++);
  }
}

/**
 * The calls a trace's events record, each under the call that made it. A start seen twice keeps the first. A call
 * without its finish is running only while `run`, the run's status, is: a run that was interrupted records no end.
 * An event of a type this page does not know is skipped.
 */
export function callTree(events: readonly RunEvent[], run: string): Call[] {
  const status = run === "running" ? "running" : "unfinished";
  const tree: Tree = { roots: [], calls: new Map(), status, finishes: 0 };
  for (const event of events) {
    if (event.type === "started") {
      addStarted(tree, event);
    } else if (event.type === "message" || event.type === "retry" || event.type === "finished") {
      addToCall(tree, event);
    }
  }
  return tree.roots;
}
