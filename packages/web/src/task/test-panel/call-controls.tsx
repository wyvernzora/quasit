import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { errorId } from "../../controls/field-id.js";
import { control, FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { JsonField } from "../../json/field.js";
import type { Schema } from "../../json/served-schema.js";

import type { CallPath } from "./call-paths.js";
import { modeChoices, type TestMode } from "./modes.js";

interface ModeSelect {
  readonly row: CallPath;
  readonly mode: TestMode;
  readonly recorded: boolean;
  readonly setMode: (target: string, mode: TestMode) => void;
}

/** Focus the mode of the first of these targets that has one, from a button that goes away as it is pressed. */
export function focusMode(pressed: HTMLElement, targets: readonly string[]) {
  const selects = [...(pressed.closest("aside")?.querySelectorAll("select") ?? [])];
  selects.find(({ dataset: { target } }) => target !== undefined && targets.includes(target))?.focus();
}

export function modeSelect({ row, mode, recorded, setMode }: ModeSelect) {
  return (
    <select
      aria-label={"Mode for " + row.path}
      data-target={row.id}
      className={cn(control, "min-h-[30px] px-1.5 py-0.5 font-bold")}
      value={mode}
      onChange={event => {
        setMode(row.id, event.target.value as TestMode);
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
    <ConsoleButton
      small
      aria-label={"Pin the recorded answer for " + row.path}
      className="self-start"
      onClick={event => {
        focusMode(event.currentTarget, [row.id]);
        onPin();
      }}
    >
      <Icon name="pinned" />
      Pin recorded answer
    </ConsoleButton>
  );
}

interface MockField {
  readonly row: CallPath;
  readonly mock: string;
  readonly error: string | undefined;
  /** Of what the target gives. */
  readonly schema: Schema | undefined;
  readonly setMock: (target: string, text: string) => void;
}

export function mockField({ row, mock, error, schema, setMock }: MockField) {
  const field = "mock " + row.key;
  return (
    <>
      <JsonField
        name={field}
        label={"Mocked answer for " + row.path}
        {...{ text: mock, schema, error }}
        onChange={text => {
          setMock(row.id, text);
        }}
      />
      {error !== undefined && <FieldError id={errorId(field)}>{error}</FieldError>}
    </>
  );
}
