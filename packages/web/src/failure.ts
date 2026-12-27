import type { Call, RunEvent } from "./trace.js";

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
  if (calls.length > 0) return undefined;
  for (const event of events) if (event.type === "ended") return event.error;
  return undefined;
}
