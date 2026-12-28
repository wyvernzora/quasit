import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { errorId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";

import type { CallPath } from "./call-paths.js";
import type { RecordedAnswers } from "./recorded.js";
import { blockedBy, modeChoices, type Modes, modeOf, type RowIndex, rowText, type TestMode } from "./modes.js";
import { pinText } from "./pins.js";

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
  /** The entries a pin sends by target, as the panel's source run recorded them, and the run's ID. */
  readonly pins: RecordedAnswers;
  readonly runId: string;
  readonly onPin: () => void;
}

/**
 * One call path of the test panel as the design draws it, indented by its depth: the mode's icon, the target and its
 * kind, the mode of its target, which every row of that target shares, or that the run never reaches it; what that
 * mode does; the button that pins the answer its run recorded; and for a mocked target the answer it gets.
 */
export function TestCallRow({ row, index, modes, mock, error, setMode, setMock, pins, runId, onPin }: Props) {
  const { target, title, sub } = row.node;
  const recorded = pins.get(target);
  const blocked = blockedBy(row, index, modes, pins) !== undefined;
  const mode = modeOf(row, modes);
  const look = blocked ? { icon: "off" as const, tone: "text-muted-foreground" } : looks[mode];
  const pinned = recorded && pinText(recorded, runId, row.node.task !== undefined);
  const { text, warn } = rowText(row, index, modes, pinned, pins);
  const field = "mock " + row.key;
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
          <select
            aria-label={"Mode for " + row.key}
            className={cn(control, "min-h-[30px] px-1.5 py-0.5 font-bold")}
            value={mode}
            onChange={event => {
              setMode(target, event.target.value as TestMode);
            }}
          >
            {modeChoices(row, recorded !== undefined).map(choice => (
              <option key={choice} value={choice}>
                {looks[choice].word}
              </option>
            ))}
          </select>
        )}
      </div>
      <span className={cn("text-[12.5px] text-muted-foreground", warn && "font-semibold text-warn")}>{text}</span>
      {recorded && !blocked && mode !== "pinned" && (
        <ConsoleButton
          small
          aria-label={"Pin the recorded answer for " + row.key}
          className="self-start"
          onClick={onPin}
        >
          <Icon name="pinned" />
          Pin recorded answer
        </ConsoleButton>
      )}
      {mode === "mocked" && !blocked && (
        <>
          <input
            {...invalid(field, error)}
            aria-label={"Mocked answer for " + row.key}
            spellCheck={false}
            className={cn(control, "border-dashed font-mono text-[12px]")}
            value={mock}
            onChange={event => {
              setMock(target, event.target.value);
            }}
          />
          {error !== undefined && <FieldError id={errorId(field)}>{error}</FieldError>}
        </>
      )}
    </div>
  );
}
