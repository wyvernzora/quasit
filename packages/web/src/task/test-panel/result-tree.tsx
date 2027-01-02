import type { RefObject } from "react";

import { callName, outcomeLine } from "../../trace/call-facts.js";
import type { Call } from "../../trace/call-tree.js";
import { treeMove } from "../../trace/tree-rows.js";
import { cn } from "../../components/ui/utils.js";
import { Icon } from "../../controls/icon.js";
import { UncertainChip } from "../../run/call-tree-row.js";
import { statusLook } from "../../runs/status.js";

interface CallsTree {
  readonly rows: readonly { readonly call: Call; readonly depth: number }[];
  readonly selectedIndex: number;
  readonly elements: RefObject<(HTMLButtonElement | null)[]>;
  readonly setPicked: (id: string) => void;
}

/** A test's calls as a tree, one tab stop: Up, Down, Home and End move the selection and the focus. */
export function callsTree({ rows, selectedIndex, elements, setPicked }: CallsTree) {
  return (
    <div
      role="tree"
      aria-label="Calls in this test"
      className="rounded-md border border-border bg-card p-1"
      onKeyDown={event => {
        const next = treeMove(rows.length, selectedIndex, event.key);
        const row = next === undefined ? undefined : rows[next];
        if (next === undefined || !row) {
          return;
        }
        event.preventDefault();
        elements.current[next]?.focus();
        setPicked(row.call.id);
      }}
    >
      {rows.map(({ call: each, depth }, index) =>
        resultCall({
          call: each,
          depth,
          selected: index === selectedIndex,
          setPicked,
          ref: element => {
            elements.current[index] = element;
          },
        }),
      )}
    </div>
  );
}

interface ResultCall {
  readonly call: Call;
  readonly depth: number;
  readonly selected: boolean;
  readonly setPicked: (id: string) => void;
  readonly ref: (element: HTMLButtonElement | null) => void;
}

/** A call of the tree, with its status and its output in brief or how it failed. */
function resultCall({ call, depth, selected, setPicked, ref }: ResultCall) {
  const look = statusLook(call.status);
  return (
    <button
      key={call.id}
      ref={ref}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={() => {
        setPicked(call.id);
      }}
      style={{ paddingLeft: 6 + depth * 14 }}
      className={cn(
        "flex min-h-[30px] w-full items-start gap-2 rounded-[5px] py-1 pr-2 text-left hover:bg-accent",
        selected && "bg-selected shadow-[inset_0_0_0_1.5px_var(--ring)] hover:bg-selected",
      )}
    >
      <Icon name={look.icon} className={cn("mt-px", look.tone)} />
      <span className="min-w-0">
        <span className="font-mono text-[12px] font-semibold" title={call.name}>
          {callName(call)}
        </span>{" "}
        {call.uncertainEffect && <UncertainChip />}
        <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">{outcomeLine(call)}</span>
      </span>
    </button>
  );
}
