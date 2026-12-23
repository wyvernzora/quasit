import { useEffect, useRef, useState } from "react";

import { CallRow } from "./call-row.js";
import type { RowMarks } from "./row-text.js";
import type { Call } from "./trace.js";
import { selectionAfterCollapse, treeKey, visibleRows } from "./tree-nav.js";

interface Props {
  readonly calls: readonly Call[];
  readonly selected: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly collapsed: ReadonlySet<string>;
  readonly setCollapsed: (collapsed: ReadonlySet<string>) => void;
  readonly marks: (call: Call) => RowMarks;
}

/**
 * The calls of a run as an accessible tree, nested in dispatch order. One row at a time takes focus, moved by the keys
 * `treeKey` reads; a click or Enter or Space selects a call.
 */
export function CallTree({ calls, selected, onSelect, collapsed, setCollapsed, marks }: Props) {
  const [focused, setFocused] = useState<string>();
  const items = useRef(new Map<string, HTMLLIElement>());
  const tree = useRef<HTMLUListElement>(null);
  const rows = visibleRows(calls, collapsed);
  const shown = (id: string | undefined) => rows.some(row => row.call.id === id);
  const focus = shown(focused) ? focused : shown(selected) ? selected : rows[0]?.call.id;
  useEffect(() => {
    // Focus follows the keys only while it is in the tree, so a refresh of the trace never takes it.
    if (focus !== undefined && tree.current?.contains(document.activeElement)) items.current.get(focus)?.focus();
  }, [focus]);
  const place = (id: string, element: HTMLLIElement | null) => {
    if (element) items.current.set(id, element);
    else items.current.delete(id);
  };
  // A collapse that hides the selected call selects the row that hid it, so a selected row is always shown.
  const collapse = (next: ReadonlySet<string>) => {
    setCollapsed(next);
    const moved = selectionAfterCollapse(calls, next, selected);
    if (moved !== undefined && moved !== selected) onSelect(moved);
  };
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setFocused(id);
    collapse(next);
  };
  const render = (list: readonly Call[], depth: number) =>
    list.map(call => (
      <CallRow
        key={call.id}
        {...{ call, depth, marks, collapsed, selected, focus, place, children: render }}
        onClick={id => {
          setFocused(id);
          onSelect(id);
        }}
        onToggle={toggle}
      />
    ));
  return (
    <ul
      className="calls"
      role="tree"
      aria-label="Calls"
      ref={tree}
      onKeyDown={event => {
        if (focus === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
        const next = treeKey(rows, collapsed, focus, event.key);
        if (!next) return;
        event.preventDefault();
        setFocused(next.focus);
        if (next.collapsed !== collapsed) collapse(next.collapsed);
        if (next.select !== undefined) onSelect(next.select);
      }}
    >
      {render(calls, 0)}
    </ul>
  );
}
