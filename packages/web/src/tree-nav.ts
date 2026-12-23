import { ancestors } from "./failure.js";
import type { Call } from "./trace.js";

/** One row of the call tree as shown: a call, how deep it is, the call that made it and whether it made any. */
export interface Row {
  readonly call: Call;
  readonly depth: number;
  readonly parent: string | undefined;
  readonly expandable: boolean;
}

/** The rows shown, in dispatch order: every call, except those below a collapsed one. */
export function visibleRows(roots: readonly Call[], collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const walk = (calls: readonly Call[], depth: number, parent: string | undefined) => {
    for (const call of calls) {
      rows.push({ call, depth, parent, expandable: call.children.length > 0 });
      if (!collapsed.has(call.id)) walk(call.children, depth + 1, call.id);
    }
  };
  walk(roots, 0, undefined);
  return rows;
}

/** Where a key leaves the tree: the row with focus, the collapsed calls, and the call selected when the key selects. */
export interface TreeState {
  readonly focus: string;
  readonly collapsed: ReadonlySet<string>;
  readonly select?: string;
}

const toggled = (collapsed: ReadonlySet<string>, id: string, collapse: boolean) => {
  const next = new Set(collapsed);
  if (collapse) next.add(id);
  else next.delete(id);
  return next;
};

/**
 * What a key does on the tree, as the tree pattern of WAI-ARIA has it: Up and Down move through the rows shown, Right
 * expands a collapsed row or enters an expanded one, Left collapses an expanded row or goes to the row that made it,
 * Home and End go to the first and the last row, and Enter and Space select. A key the tree does not use, or focus on
 * no row shown, gives undefined.
 */
export function treeKey(
  rows: readonly Row[],
  collapsed: ReadonlySet<string>,
  focus: string,
  key: string,
): TreeState | undefined {
  const index = rows.findIndex(row => row.call.id === focus);
  const row = rows[index];
  if (!row) return undefined;
  const to = (target: Row | undefined): TreeState => ({ focus: target?.call.id ?? focus, collapsed });
  const open = row.expandable && !collapsed.has(focus);
  switch (key) {
    case "ArrowDown":
      return to(rows[index + 1]);
    case "ArrowUp":
      return to(rows[index - 1]);
    case "Home":
      return to(rows[0]);
    case "End":
      return to(rows.at(-1));
    case "ArrowRight":
      if (!row.expandable) return to(row);
      return open ? to(rows[index + 1]) : { focus, collapsed: toggled(collapsed, focus, false) };
    case "ArrowLeft":
      if (open) return { focus, collapsed: toggled(collapsed, focus, true) };
      return to(rows.find(other => other.call.id === row.parent));
    case "Enter":
    case " ":
      return { focus, collapsed, select: focus };
    default:
      return undefined;
  }
}

/** The collapsed calls with each of `above`, the calls above one call, expanded, so that the call is shown. */
export function reveal(collapsed: ReadonlySet<string>, above: readonly string[]): ReadonlySet<string> {
  return above.some(id => collapsed.has(id)) ? new Set([...collapsed].filter(id => !above.includes(id))) : collapsed;
}

/**
 * The call selected once the calls in `collapsed` are collapsed: the selected call while it is shown, else the
 * outermost collapsed call above it, which is the row that now stands for it.
 */
export function selectionAfterCollapse(
  roots: readonly Call[],
  collapsed: ReadonlySet<string>,
  selected: string | undefined,
): string | undefined {
  if (selected === undefined) return undefined;
  return ancestors(roots, selected)?.find(id => collapsed.has(id)) ?? selected;
}
