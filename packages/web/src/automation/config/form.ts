import { edited } from "../../schema-form/edited.js";
import type { Edits, Stored } from "../../schema-form/values.js";
import type { Field } from "../../schema-form/fields.js";
import type { SetChoice } from "../../tasks/set-choice.js";
import type { EditedAutomation, LiveAutomation } from "../../automations/live/entries.js";
import { interval, type Unit, unitSeconds } from "../../automations/words.js";

/** What the form edits of an automation, without an ID for one not saved yet. */
export type AutomationDraft = EditedAutomation &
  Pick<LiveAutomation, "setId"> &
  Partial<Pick<LiveAutomation, "automationId">>;

/** What is typed of an object of each task, nothing for one without an edit. */
export type TypedOf = ReadonlyMap<string, Edits | undefined>;

/**
 * The Configuration tab's form: the automation it edits as stored, its `base`, every field as typed, the trigger's kind
 * choosing which fields count, and what is typed of the poll's settings and of the input, kept for each task.
 */
export interface AutomationForm {
  /** The automation as it was when its form was opened, or a new one's defaults. */
  readonly base: AutomationDraft;
  readonly name: string;
  readonly set: SetChoice;
  /** The ID of the task it starts. */
  readonly task: string;
  readonly kind: "poll" | "schedule";
  /** The ID of the task it polls. */
  readonly source: string;
  readonly every: string;
  readonly unit: Unit;
  readonly cron: string;
  readonly zone: string;
  /** What is typed of the settings of each task that was chosen to poll, by its ID. */
  readonly settings: TypedOf;
  /** What is typed of the input of each task that was chosen to start, by its ID. */
  readonly inputs: TypedOf;
}

/** The fields the form draws, each `undefined` for one JSON text of the whole object. */
export interface FormFields {
  readonly input: readonly Field[] | undefined;
  readonly settings: readonly Field[] | undefined;
}

const none = { cron: "", zone: "", source: "", every: "", unit: "s" as const };

/** An automation as the form shows it, not edited yet. */
export function formOf(base: AutomationDraft): AutomationForm {
  const { name, setId, taskId, producer } = base;
  const shown = { base, name, set: { setId }, task: taskId, ...none, settings: new Map(), inputs: new Map() };
  if (producer.kind === "schedule") {
    return { ...shown, kind: "schedule", cron: producer.cron, zone: producer.timezone ?? "" };
  }
  const { every, unit } = interval(producer.everyMs / 1000);
  return { ...shown, kind: "poll", source: producer.taskId, every: String(every), unit };
}

/** The server has an empty object where nothing is given, which the form shows as nothing. */
const given = (value: Stored) => (value && Object.keys(value).length > 0 ? value : undefined);

/** The fixed input the form edits: the base's, unless the task was changed, which starts it from none. */
export const storedInput = ({ base, task }: AutomationForm): Stored =>
  task === base.taskId ? given(base.input) : undefined;

/** The poll settings the form edits: the base's, while it polls the source the base polls, else none. */
export const storedSettings = ({ base: { producer }, kind, source }: AutomationForm): Stored =>
  kind === "poll" && producer.kind === "poll" && source === producer.taskId ? given(producer.settings) : undefined;

/**
 * The automation the form writes, all but its set: its base with the edits. JSON that does not parse is an error under its path, such as
 * `input/filters`, and only what is drawn counts: a schedule's form has no poll settings.
 */
export function automationOf(form: AutomationForm, fields: FormFields) {
  const { base, name, task, kind, source, cron, zone } = form;
  const isNew = base.automationId === undefined;
  const written = {
    edits: form.inputs.get(task),
    fields: fields.input,
    key: "input",
    fresh: isNew || task !== base.taskId,
  };
  const input = edited(storedInput(form), written);
  if (kind === "schedule") {
    // As the server tells it, so that what is stored can be compared with it.
    const producer = { kind, cron, timezone: zone || "UTC" };
    return { automation: { name, taskId: task, producer, input: input.value ?? {} }, errors: input.errors };
  }
  const isOther = base.producer.kind !== "poll" || source !== base.producer.taskId;
  const polled = { edits: form.settings.get(source), fields: fields.settings, key: "with", fresh: isNew || isOther };
  const settings = edited(storedSettings(form), polled);
  const everyMs = Number(form.every) * unitSeconds(form.unit) * 1000;
  const producer = { kind, taskId: source, everyMs, settings: settings.value ?? {} };
  return {
    automation: { name, taskId: task, producer, input: input.value ?? {} },
    errors: { ...input.errors, ...settings.errors },
  };
}
