import type { RunEvent } from "@quasit/api";

import { callName } from "./call-facts.js";
import { flatCalls } from "./tree-rows.js";
import type { Call } from "./call-tree.js";

/** Every call below `call`, in dispatch order. */
const below = (call: Call): Call[] => call.children.flatMap(child => [child, ...below(child)]);

/** The call with the ID `id`, if the tree has one. */
export function findCall(roots: readonly Call[], id: string): Call | undefined {
  return roots.flatMap(root => [root, ...below(root)]).find(call => call.id === id);
}

/**
 * The error a run ended with when it recorded no call, which would otherwise show it: the code its `ended` event
 * records, which is all the trace keeps of it. None for a run with a call or without an error.
 */
export function runError(events: readonly RunEvent[], calls: readonly Call[]) {
  if (calls.length > 0) {
    return undefined;
  }
  for (const event of events) {
    if (event.type === "ended") {
      return event.error;
    }
  }
  return undefined;
}

/**
 * The first call of a tree to fail, by when it finished, with an error or the text its tool gave. A call that ended
 * otherwise with an error, such as one cancelled because its caller ran out of time, counts only when none failed.
 */
export function firstFailed(calls: readonly Call[]) {
  const ended = flatCalls(calls)
    .map(({ call }) => call)
    .filter(call => call.finishOrder !== undefined && (call.errorText ?? call.error) !== undefined)
    .sort((a, b) => (a.finishOrder ?? 0) - (b.finishOrder ?? 0));
  return ended.find(call => call.status === "failed") ?? ended[0];
}

/** How a call failed, by its name and the server's text, such as a refused call's. */
export const failedCallText = (call: Call) => callName(call) + ": " + (call.errorText ?? call.error ?? "");

/** How a run that failed before any call ended, as the run page words it. */
export const endedText = (error: string) => "The run ended with " + error + " before its first call.";
