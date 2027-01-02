import { control, FormField, invalid } from "../../controls/form.js";
import { type Unit, units } from "../../automations/words.js";

import type { AutomationForm } from "./form.js";

/** A radio of the trigger's kind. */
export function Kind({
  checked,
  label,
  onPick,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly onPick: () => void;
}) {
  return (
    <label className="flex items-center gap-[7px]">
      <input type="radio" name="trigger-kind" checked={checked} onChange={onPick} />
      {label}
    </label>
  );
}

interface EveryProps {
  readonly form: AutomationForm;
  readonly error: string | undefined;
  readonly onChange: (change: Partial<AutomationForm>) => void;
}

/** How often a poll runs: a number and its unit, seconds first. */
export function EveryField({ form, error, onChange }: EveryProps) {
  return (
    <FormField name="every" label="Every" error={error}>
      <div className="flex gap-2">
        <input
          {...invalid("every", error)}
          type="number"
          min={1}
          className={control + " w-[110px]"}
          value={form.every}
          onChange={event => {
            onChange({ every: event.target.value });
          }}
        />
        <select
          aria-label="Unit"
          className={control}
          value={form.unit}
          onChange={event => {
            onChange({ unit: event.target.value as Unit });
          }}
        >
          {units.toReversed().map(unit => (
            <option key={unit.id} value={unit.id}>
              {unit.name}
            </option>
          ))}
        </select>
      </div>
    </FormField>
  );
}
