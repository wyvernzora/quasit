import { control, Fieldset, FormField, invalid } from "../../controls/form.js";
import type { LiveTasks } from "../../automations/live/entries.js";

import { triggerHelp } from "./drafts.js";
import type { AutomationForm } from "./form.js";
import type { taskOptions } from "./schema.js";
import { EveryField, Kind } from "./trigger-parts.js";

interface Props {
  readonly form: AutomationForm;
  /** The tasks it can poll, and the one it polls when that is not among them. */
  readonly sources: ReturnType<typeof taskOptions>;
  readonly tasks: LiveTasks;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (change: Partial<AutomationForm>) => void;
}

const help = "text-[12.5px] text-ink-2";

/** What starts the automation: a schedule's expression and zone, or the task it polls and how often. */
export function TriggerFieldset({ form, sources, tasks, errors, onChange }: Props) {
  return (
    <Fieldset legend="Trigger">
      <div className="flex flex-wrap gap-x-[18px] gap-y-1.5">
        <Kind
          checked={form.kind === "schedule"}
          label="On a schedule"
          onPick={() => {
            onChange({ kind: "schedule" });
          }}
        />
        <Kind
          checked={form.kind === "poll"}
          label="Poll a task on an interval"
          onPick={() => {
            onChange({ kind: "poll" });
          }}
        />
      </div>
      {form.kind === "schedule"
        ? scheduleFields({ form, errors, onChange })
        : pollFields({ form, sources, errors, onChange })}
      <span className={help}>{triggerHelp(form, tasks)}</span>
    </Fieldset>
  );
}

function scheduleFields({ form, errors, onChange }: Omit<Props, "sources" | "tasks">) {
  const text = (key: "cron" | "zone") => ({
    ...invalid(key, errors[key]),
    type: "text",
    value: form[key],
    onChange: (event: { target: { value: string } }) => {
      onChange({ [key]: event.target.value });
    },
  });
  return (
    <>
      <FormField
        name="cron"
        label="Cron expression"
        error={errors.cron}
        help="Five fields: minute, hour, day of month, month, day of week. Or @hourly, @daily, @weekly, @monthly, @yearly."
      >
        <input {...text("cron")} className={control + " max-w-[260px] font-mono text-[12.5px]"} />
      </FormField>
      <FormField
        name="zone"
        label="Time zone"
        error={errors.zone}
        help="A zone name such as Europe/Stockholm. Empty means UTC."
      >
        <input {...text("zone")} placeholder="UTC" className={control + " max-w-[260px]"} />
      </FormField>
    </>
  );
}

function pollFields({ form, sources, errors, onChange }: Omit<Props, "tasks">) {
  return (
    <>
      <FormField name="source" label="Task to poll" error={errors.source}>
        <select
          {...invalid("source", errors.source)}
          className={control + " max-w-[420px]"}
          value={form.source}
          onChange={event => {
            onChange({ source: event.target.value });
          }}
        >
          {form.source === "" && <option value="">—</option>}
          {sources.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </FormField>
      <EveryField form={form} error={errors.every} onChange={onChange} />
    </>
  );
}
