import type { Call } from "./call-tree.js";

/** The calls of a tree in the order they are listed, each with its depth. */
export function flatCalls(roots: readonly Call[], depth = 0): { readonly call: Call; readonly depth: number }[] {
  return roots.flatMap(call => [{ call, depth }, ...flatCalls(call.children, depth + 1)]);
}

/** The row a key moves to in the tree: Up and Down by one, Home and End to the ends; undefined for any other key. */
export function treeMove(rows: number, index: number, key: string) {
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return rows - 1;
  }
  if (key === "ArrowDown") {
    return Math.min(rows - 1, index + 1);
  }
  if (key === "ArrowUp") {
    return Math.max(0, index - 1);
  }
  return undefined;
}
