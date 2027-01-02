import type { CallFinished, CallStarted, ConversationMessage, RunEvent, RunOutcome } from "@quasit/api";
import type { SavedTarget } from "@quasit/api/internal";

import { finish, type OfCall, startedCall } from "./call-records.js";

/** One call of a run with the calls it made, in the order they started, and what its start and its finish recorded. */
export interface Call
  extends
    Pick<CallStarted, "name" | "driver" | "mode" | "unlisted" | "input" | "queuedAt">,
    Pick<CallFinished, "output" | "error" | "errorText" | "usage"> {
  id: string;
  /** Exactly what was called, which only a saved run tells. */
  target?: SavedTarget;
  /** Whether the target is a task, which the trace says by recording its revision. */
  task: boolean;
  /** `running` until it finishes, `unfinished` when the run is no longer running and the call never finished. */
  status: RunOutcome | "running" | "unfinished";
  startedAt: number;
  durationMs?: number;
  /** Where its finish comes among the trace's finishes, which the trace keeps in the order they happened. */
  finishOrder?: number;
  messages: ConversationMessage[];
  /** The model was asked, and what it was told may not be shown. */
  hidesConversation?: true;
  /** Something of the call is missing or does not agree with the rest. */
  incomplete?: true;
  /** The call may have changed something outside of the run, though no result says so. */
  uncertainEffect?: true;
  retries: string[];
  children: Call[];
}

interface Tree {
  readonly roots: Call[];
  readonly calls: Map<string, Call>;
  readonly status: Call["status"];
  finishes: number;
}

function addStarted(tree: Tree, event: CallStarted) {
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
