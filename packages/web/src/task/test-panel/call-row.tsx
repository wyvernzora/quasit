import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { Icon } from "../../controls/icon.js";

import type { CallPath } from "./call-paths.js";
import type { RecordedAnswers } from "./recorded.js";
import { blockedBy, type Modes, modeOf, type RowIndex, rowText, type TestMode } from "./modes.js";
import { pinText } from "./pins.js";
import { mockField, modeSelect, pinButton } from "./call-controls.js";

interface Props {
  readonly row: CallPath;
  /** Every row by its key. */
  readonly index: RowIndex;
  readonly modes: Modes;
  /** The answer written for the row's target, as JSON text. */
  readonly mock: string;
  /** Why that answer is refused, when it is. */
  readonly error: string | undefined;
  readonly setMode: (target: string, mode: TestMode) => void;
  readonly setMock: (target: string, text: string) => void;
  /** The entries a pin sends by target, and the ID of the run that recorded them, none when a case holds them. */
  readonly pins: RecordedAnswers;
  readonly runId: string | undefined;
  readonly onPin: () => void;
}

/** Whether a row offers the answer the source run recorded; a case's are pinned as it is taken. */
const offersPin = ({ row, pins, runId }: Props, mode: TestMode) =>
  runId !== undefined && mode !== "pinned" && pins.has(row.node.target);

/**
 * One call path of the test panel as the design draws it, indented by its depth: the mode's icon, the target and its
 * kind, the mode of its target, which every row of that target shares, or that the run never reaches it; what that
 * mode does; the button that pins the answer the source run recorded; and for a mocked target the answer it gets.
 */
export function TestCallRow(props: Props) {
  const { row, index, modes, mock, error, setMode, setMock, pins, runId, onPin } = props;
  const { target, title, sub } = row.node;
  const recorded = pins.get(target);
  const blocked = blockedBy(row, index, modes, pins) !== undefined;
  const mode = modeOf(row, modes);
  const look = blocked ? { icon: "off" as const, tone: "text-muted-foreground" } : looks[mode];
  const pinned = recorded && pinText(recorded, runId, row.node);
  const { text, warn } = rowText(row, { index, modes, pinned, pins });
  return (
    <div className="flex flex-col gap-1 border-t border-hairline py-[7px]" style={{ paddingLeft: row.depth * 16 }}>
      <div className="flex items-center gap-2">
        <Icon name={look.icon} className={look.tone} />
        <span className="min-w-0 flex-1">
          <span className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]" title={target}>
            {title}
          </span>
          <span className="block text-[12.5px] text-muted-foreground">{sub}</span>
        </span>
        {blocked ? (
          <span className="text-[12.5px] font-semibold text-muted-foreground">Not reached</span>
        ) : (
          modeSelect({ row, mode, recorded: recorded !== undefined, setMode })
        )}
      </div>
      <span className={cn("text-[12.5px] text-muted-foreground empty:hidden", warn && "font-semibold text-warn")}>
        {text}
      </span>
      {!blocked && offersPin(props, mode) && pinButton(row, onPin)}
      {mode === "mocked" && !blocked && mockField({ row, mock, error, setMock })}
    </div>
  );
}
