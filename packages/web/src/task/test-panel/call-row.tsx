import type { ToolList } from "@quasit/api/internal";

import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { errorId } from "../../controls/field-id.js";
import { FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import type { Linked } from "../../tasks/saved.js";
import { interfaceOf } from "../may-call/grants.js";

import type { CallPath } from "./call-paths.js";
import { mockField, modeSelect, pinButton } from "./call-controls.js";
import { blockedBy, type Modes, modeOf, type RowIndex, rowText, type TestMode } from "./modes.js";
import { pinText } from "./pins.js";
import type { RecordedAnswers } from "./recorded.js";

interface Props {
  readonly row: CallPath;
  /** Every row by its key. */
  readonly index: RowIndex;
  readonly modes: Modes;
  /** What tells what the targets give, the tools as they were read last. */
  readonly linked: Linked;
  readonly tools: ToolList | undefined;
  /** The answer written for the row's target, as JSON text. */
  readonly mock: string;
  /** Why that answer is refused, when it is. */
  readonly error: string | undefined;
  readonly setMode: (target: string, mode: TestMode) => void;
  readonly setMock: (target: string, text: string) => void;
  /** The recorded answers by target, and what recorded them, such as `run 7f3a9c2e`, if there is such. */
  readonly pins: RecordedAnswers;
  readonly from: string | undefined;
  readonly onPin: () => void;
}

/** What a row shows: how it is set, or that the run never reaches it, and what that does. */
function lookOf({ row, index, modes, pins, from }: Props) {
  const recorded = pins.get(row.id);
  const isReached = blockedBy(row, index, modes, pins) === undefined;
  const mode = modeOf(row, modes);
  const pinned = recorded && from !== undefined ? pinText(recorded, from, row) : undefined;
  return {
    ...{ isReached, mode, isRecorded: recorded !== undefined },
    ...(isReached ? looks[mode] : { icon: "off" as const, tone: "text-muted-foreground" }),
    ...rowText(row, { index, modes, pinned, pins }),
  };
}

/**
 * One call path of the test panel as the design draws it, indented by its depth: the mode's icon, the target and its
 * kind, the mode of its target, which every row of that target shares, or that the run never reaches it; what that
 * mode does; the button that pins the answer the source run recorded; and for a mocked target the answer it gets.
 */
export function TestCallRow(props: Props) {
  const { row, setMode } = props;
  const { isReached, mode, isRecorded, icon, tone, text, warn } = lookOf(props);
  return (
    <div className="flex flex-col gap-1 border-t border-hairline py-[7px]" style={{ paddingLeft: row.depth * 16 }}>
      <div className="flex items-center gap-2">
        <Icon name={icon} className={tone} />
        <span className="min-w-0 flex-1">
          <span className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]" title={row.node.target}>
            {row.node.title}
          </span>
          <span className="block text-[12.5px] text-muted-foreground">{row.node.sub}</span>
        </span>
        {isReached ? (
          modeSelect({ row, mode, recorded: isRecorded, setMode })
        ) : (
          <span className="text-[12.5px] font-semibold text-muted-foreground">Not reached</span>
        )}
      </div>
      <span className={cn("text-[12.5px] text-muted-foreground empty:hidden", warn && "font-semibold text-warn")}>
        {text}
      </span>
      {isReached && <RowAnswer {...props} {...{ mode, isRecorded }} />}
    </div>
  );
}

type AnswerProps = Props & Pick<ReturnType<typeof lookOf>, "mode" | "isRecorded">;

/** Of a row that the run reaches, the button that pins, or the answer that it gets and why that is refused. */
function RowAnswer({ row, linked, tools, mock, error, setMock, onPin, mode, isRecorded }: AnswerProps) {
  return (
    <>
      {isRecorded && mode !== "pinned" && pinButton(row, onPin)}
      {mode === "pinned" && error !== undefined && <FieldError id={errorId("pin " + row.key)}>{error}</FieldError>}
      {mode === "mocked" && mockField({ row, mock, error, setMock, schema: interfaceOf(row, linked, tools)?.output })}
    </>
  );
}
