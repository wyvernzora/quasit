import type { Call } from "./trace.js";

/** Every call below `call`, in dispatch order. */
const below = (call: Call): Call[] => call.children.flatMap(child => [child, ...below(child)]);

/** The call with the ID `id`, if the tree has one. */
export function findCall(roots: readonly Call[], id: string): Call | undefined {
  return roots.flatMap(root => [root, ...below(root)]).find(call => call.id === id);
}
