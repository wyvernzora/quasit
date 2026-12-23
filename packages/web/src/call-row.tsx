import type { ReactNode } from "react";

import { badges, duration, glyph, markWords, rowLabel, type RowMarks } from "./row-text.js";
import type { Call } from "./trace.js";

interface Props {
  readonly call: Call;
  readonly depth: number;
  readonly marks: (call: Call) => RowMarks;
  readonly collapsed: ReadonlySet<string>;
  readonly selected: string | undefined;
  readonly focus: string | undefined;
  readonly onClick: (id: string) => void;
  readonly onToggle: (id: string) => void;
  readonly place: (id: string, element: HTMLLIElement | null) => void;
  readonly children: (calls: readonly Call[], depth: number) => ReactNode;
}

/** A call's status as a glyph and a word, so that it is never told by colour alone. */
export function Status({ status }: { status: string }) {
  return (
    <span className={"status " + status}>
      <span aria-hidden="true">{glyph(status)}</span> {status}
    </span>
  );
}

/** One call of the tree as a tree item, with the calls it made below it unless it is collapsed. */
export function CallRow({ call, depth, marks, collapsed, selected, focus, onClick, onToggle, place, children }: Props) {
  const own = marks(call);
  const expandable = call.children.length > 0;
  const open = expandable && !collapsed.has(call.id);
  const classes = [
    "call",
    own.onPath ? "on-path" : "",
    own.completed ? "completed" : "",
    selected === call.id && "selected",
  ];
  return (
    <li
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected === call.id}
      aria-label={rowLabel(call, own)}
      {...(expandable && { "aria-expanded": open })}
      tabIndex={focus === call.id ? 0 : -1}
      ref={element => {
        place(call.id, element);
      }}
    >
      <div
        className={classes.filter(Boolean).join(" ")}
        onClick={() => {
          onClick(call.id);
        }}
      >
        <span
          className="twisty"
          aria-hidden="true"
          onClick={event => {
            event.stopPropagation();
            if (expandable) onToggle(call.id);
          }}
        >
          {expandable ? (open ? "▾" : "▸") : ""}
        </span>
        <span className="target">{call.name}</span>
        <span className="call-facts">
          <span className="driver">{call.driver}</span>
          <Status status={call.status} />
          {call.durationMs !== undefined && <span className="duration">{duration(call)}</span>}
          {call.error && <span className="code-name">{call.error}</span>}
          {badges(call).map(badge => (
            <span key={badge.text} className={"mode " + badge.text} title={badge.label}>
              {badge.text}
            </span>
          ))}
          {markWords(own).map(word => (
            <span key={word} className="mark">
              {word}
            </span>
          ))}
        </span>
      </div>
      {open && <ul role="group">{children(call.children, depth + 1)}</ul>}
    </li>
  );
}
