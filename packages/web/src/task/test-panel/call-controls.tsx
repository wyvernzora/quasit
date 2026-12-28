import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { errorId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";

import type { CallPath } from "./call-paths.js";
import { modeChoices, type TestMode } from "./modes.js";

interface ModeSelect {
  readonly row: CallPath;
  readonly mode: TestMode;
  readonly recorded: boolean;
  readonly setMode: (target: string, mode: TestMode) => void;
}

export function modeSelect({ row, mode, recorded, setMode }: ModeSelect) {
  return (
    <select
      aria-label={"Mode for " + row.key}
      className={cn(control, "min-h-[30px] px-1.5 py-0.5 font-bold")}
      value={mode}
      onChange={event => {
        setMode(row.node.target, event.target.value as TestMode);
      }}
    >
      {modeChoices(row, recorded).map(choice => (
        <option key={choice} value={choice}>
          {looks[choice].word}
        </option>
      ))}
    </select>
  );
}

export function pinButton(row: CallPath, onPin: () => void) {
  return (
    <ConsoleButton small aria-label={"Pin the recorded answer for " + row.key} className="self-start" onClick={onPin}>
      <Icon name="pinned" />
      Pin recorded answer
    </ConsoleButton>
  );
}

interface MockField {
  readonly row: CallPath;
  readonly mock: string;
  readonly error: string | undefined;
  readonly setMock: (target: string, text: string) => void;
}

export function mockField({ row, mock, error, setMock }: MockField) {
  const field = "mock " + row.key;
  return (
    <>
      <input
        {...invalid(field, error)}
        aria-label={"Mocked answer for " + row.key}
        spellCheck={false}
        className={cn(control, "border-dashed font-mono text-[12px]")}
        value={mock}
        onChange={event => {
          setMock(row.node.target, event.target.value);
        }}
      />
      {error !== undefined && <FieldError id={errorId(field)}>{error}</FieldError>}
    </>
  );
}
