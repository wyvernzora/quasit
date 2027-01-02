import type { Call } from "./call-tree.js";

/** Every call below `call`, in dispatch order. */
const below = (call: Call): Call[] => call.children.flatMap(child => [child, ...below(child)]);

/** The call with the ID `id`, if the tree has one. */
export function findCall(roots: readonly Call[], id: string): Call | undefined {
  return roots.flatMap(root => [root, ...below(root)]).find(call => call.id === id);
}

/** How a call failed, by its name and the server's text, such as a refused call's. */
export const failedCallText = (call: Call) => call.name + ": " + (call.errorText ?? call.error ?? "");
