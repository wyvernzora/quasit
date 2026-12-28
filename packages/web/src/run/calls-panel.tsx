import { useRef } from "react";

import { flatCalls, treeMove } from "../trace/call-facts.js";
import { runSpan } from "../trace/timing.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import type { Call } from "../trace/call-tree.js";

import { CallTreeRow } from "./call-tree-row.js";

interface Props {
  readonly calls: readonly Call[];
  readonly selected: string | undefined;
  readonly onSelect: (id: string) => void;
  /** The note under the tree on why the run cannot be run again, when it cannot. */
  readonly note: string | undefined;
}

/**
 * The run's calls as the design's tree: one row per call in the order they started, each indented under its caller.
 * The selected row is the tree's one stop for Tab; Up and Down move to the row before or after it and Home and End to
 * the first and the last, each moving the focus and selecting the call there.
 */
export function CallsPanel({ calls, selected, onSelect, note }: Props) {
  const rows = flatCalls(calls);
  const elements = useRef<(HTMLButtonElement | null)[]>([]);
  const root = calls[0];
  const now = Date.now();
  const span = root
    ? runSpan(
        rows.map(row => row.call),
        root,
        now,
      )
    : 1;
  const at = Math.max(
    0,
    rows.findIndex(row => row.call.id === selected),
  );
  return (
    <Panel role="region" aria-labelledby="calls-title" className="gap-1.5">
      <div className="flex items-baseline gap-2.5">
        <PanelTitle id="calls-title">Calls, in the order they ran</PanelTitle>
        <Help>Nested by caller. Bars show when each ran.</Help>
      </div>
      {rows.length === 0 && <p className="text-muted-foreground">The run recorded no call.</p>}
      <div
        role="tree"
        aria-labelledby="calls-title"
        className="flex flex-col gap-px"
        onKeyDown={event => {
          const index = rows.findIndex((_, row) => elements.current[row] === event.target);
          const to = index < 0 ? undefined : treeMove(rows.length, index, event.key);
          const row = to === undefined ? undefined : rows[to];
          if (to === undefined || !row) {
            return;
          }
          event.preventDefault();
          elements.current[to]?.focus();
          onSelect(row.call.id);
        }}
      >
        {root &&
          rows.map(({ call, depth }, index) => (
            <CallTreeRow
              key={call.id}
              {...{ call, depth, root, now, span }}
              selected={index === at}
              tabStop={index === at}
              onSelect={() => {
                onSelect(call.id);
              }}
              place={element => {
                elements.current[index] = element;
              }}
            />
          ))}
      </div>
      {note && <Help className="border-t border-hairline pt-2">{note}</Help>}
    </Panel>
  );
}
