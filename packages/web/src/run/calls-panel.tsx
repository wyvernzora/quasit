import { type KeyboardEvent, useRef } from "react";

import { flatCalls, treeMove } from "../trace/tree-rows.js";
import { runSpan } from "../trace/timing.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import type { Call } from "../trace/call-tree.js";

import { CallTreeRow } from "./call-tree-row.js";

interface Props {
  readonly calls: readonly Call[];
  readonly selected: string | undefined;
  readonly onSelect: (id: string) => void;
  /** Why the tree is not all that the run did. */
  readonly gaps: readonly string[];
  /** The note under the tree on what running the run again runs, or why it cannot be. */
  readonly note: string | undefined;
}

const callsOf = (rows: readonly { readonly call: Call }[]) => rows.map(row => row.call);

const selectedRow = (rows: readonly { readonly call: Call }[], selected: string | undefined) =>
  Math.max(
    0,
    rows.findIndex(row => row.call.id === selected),
  );

function panelHeading() {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5">
      <PanelTitle id="calls-title">Calls, in the order they ran</PanelTitle>
      <Help>Nested by caller. Bars show when each ran.</Help>
    </div>
  );
}

function underTree({ gaps, note }: Pick<Props, "gaps" | "note">) {
  return (
    <>
      {gaps.map(gap => (
        <p key={gap} className="text-bad">
          {gap}
        </p>
      ))}
      {note && <Help className="border-t border-hairline pt-2">{note}</Help>}
    </>
  );
}

interface Tree {
  readonly rows: readonly { readonly call: Call }[];
  readonly elements: readonly (HTMLButtonElement | null)[];
  readonly onSelect: (id: string) => void;
}

function moveInTree(event: KeyboardEvent, { rows, elements, onSelect }: Tree) {
  const index = rows.findIndex((_, row) => elements[row] === event.target);
  const to = index < 0 ? undefined : treeMove(rows.length, index, event.key);
  const row = to === undefined ? undefined : rows[to];
  if (to === undefined || !row) {
    return;
  }
  event.preventDefault();
  elements[to]?.focus();
  onSelect(row.call.id);
}

/**
 * The run's calls as the design's tree: one row per call in the order they started, each indented under its caller.
 * The selected row is the tree's one stop for Tab; Up and Down move to the row before or after it and Home and End to
 * the first and the last, each moving the focus and selecting the call there.
 */
export function CallsPanel({ calls, selected, onSelect, gaps, note }: Props) {
  const rows = flatCalls(calls);
  const elements = useRef<(HTMLButtonElement | null)[]>([]);
  const root = calls[0];
  const now = Date.now();
  const span = root ? runSpan(callsOf(rows), root, now) : 1;
  const selectedIndex = selectedRow(rows, selected);
  return (
    <Panel role="region" aria-labelledby="calls-title" className="gap-1.5">
      {panelHeading()}
      {rows.length === 0 && <p className="text-muted-foreground">No call of this run is told.</p>}
      <div
        role="tree"
        aria-labelledby="calls-title"
        className="flex flex-col gap-px"
        onKeyDown={event => {
          moveInTree(event, { rows, elements: elements.current, onSelect });
        }}
      >
        {root &&
          rows.map(({ call, depth }, index) => (
            <CallTreeRow
              key={call.id}
              {...{ call, depth, root, now, span }}
              selected={index === selectedIndex}
              onSelect={() => {
                onSelect(call.id);
              }}
              place={element => {
                elements.current[index] = element;
              }}
            />
          ))}
      </div>
      {underTree({ gaps, note })}
    </Panel>
  );
}
