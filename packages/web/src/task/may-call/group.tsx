import { Help } from "../../controls/panel.js";
import type { TaskView } from "../view.js";

import { ToolRowItem } from "./row.js";
import { groupTick, type rowGroups, type ToolRow } from "./rows.js";
import { Tick } from "./tick.js";

type Group = ReturnType<typeof rowGroups>[number];

interface Props extends Group {
  readonly view: TaskView;
  readonly onTick: (rows: readonly ToolRow[], isGranted: boolean) => void;
}

/** The rows of a group under its head, whose tick is for all of them that are in view. */
export function ToolGroup({ title, rows, view, onTick }: Props) {
  const { free, granted, isAll, isSome } = groupTick(rows);
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-hairline pb-1.5">
        <label className="flex flex-1 items-center gap-2.5 text-[13px] font-bold text-ink-2">
          <Tick
            aria-label={"All in " + title}
            {...{ isOn: isAll, isSome }}
            disabled={free.length + granted.length === 0}
            onTick={() => {
              onTick(isAll ? granted : free, !isAll);
            }}
          />
          {title}
        </label>
        <Help>{String(granted.length) + " of " + String(rows.length)}</Help>
      </div>
      <ul>
        {rows.map(row => (
          <ToolRowItem
            key={row.key}
            {...{ row, view }}
            onTick={() => {
              onTick([row], row.tool === undefined);
            }}
          />
        ))}
      </ul>
    </section>
  );
}
