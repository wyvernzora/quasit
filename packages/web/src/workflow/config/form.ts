import { edited } from "../../schema-form/edited.js";
import type { Edits, Stored } from "../../schema-form/values.js";
import type { Field } from "../../schema-form/fields.js";
import { typedSet } from "../../tasks/sets.js";
import type { EditedWorkflow, LiveWorkflow } from "../../workflows/live/entries.js";
import { interval, type Unit, unitSeconds } from "../../workflows/words.js";

/** What the form edits of a workflow, without an ID for one not saved yet. */
export type WorkflowDraft = EditedWorkflow & Partial<Pick<LiveWorkflow, "workflowId">>;

/** What is typed of an object of each task, nothing for one without an edit. */
export type TypedOf = ReadonlyMap<string, Edits | undefined>;

/**
 * The Configuration tab's form: the workflow it edits as stored, its `base`, every field as typed, the trigger's kind
 * choosing which fields count, and what is typed of the poll's settings and of the input, kept for each task.
 */
export interface WorkflowForm {
  /** The workflow as it was when its form was opened, or a new one's defaults. */
  readonly base: WorkflowDraft;
  readonly name: string;
  /** Its set as it is typed, which `typedSet` reads. */
  readonly set: string;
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

/** A workflow as the form shows it, not edited yet. */
export function formOf(base: WorkflowDraft): WorkflowForm {
  const { name, set, taskId, producer } = base;
  const shown = { base, name, set: set ?? "", task: taskId, ...none, settings: new Map(), inputs: new Map() };
  if (producer.kind === "schedule") {
    return { ...shown, kind: "schedule", cron: producer.cron, zone: producer.timezone ?? "" };
  }
  const { every, unit } = interval(producer.everyMs / 1000);
  return { ...shown, kind: "poll", source: producer.taskId, every: String(every), unit };
}

/** The server has an empty object where nothing is given, which the form shows as nothing. */
const given = (value: Stored) => (value && Object.keys(value).length > 0 ? value : undefined);

/** The fixed input the form edits: the base's, unless the task was changed, which starts it from none. */
export const storedInput = ({ base, task }: WorkflowForm): Stored =>
  task === base.taskId ? given(base.input) : undefined;

/** The poll settings the form edits: the base's, while it polls the source the base polls, else none. */
export const storedSettings = ({ base: { producer }, kind, source }: WorkflowForm): Stored =>
  kind === "poll" && producer.kind === "poll" && source === producer.taskId ? given(producer.settings) : undefined;

/**
 * The workflow the form writes: its base with the edits. JSON that does not parse is an error under its path, such as
 * `input/filters`, and only what is drawn counts: a schedule's form has no poll settings.
 */
export function workflowOf(form: WorkflowForm, fields: FormFields) {
  const { base, name, task, kind, source, cron, zone } = form;
  const set = typedSet(form.set) || null;
  const isNew = base.workflowId === undefined;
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
    return { workflow: { name, set, taskId: task, producer, input: input.value ?? {} }, errors: input.errors };
  }
  const isOther = base.producer.kind !== "poll" || source !== base.producer.taskId;
  const polled = { edits: form.settings.get(source), fields: fields.settings, key: "with", fresh: isNew || isOther };
  const settings = edited(storedSettings(form), polled);
  const everyMs = Number(form.every) * unitSeconds(form.unit) * 1000;
  const producer = { kind, taskId: source, everyMs, settings: settings.value ?? {} };
  return {
    workflow: { name, set, taskId: task, producer, input: input.value ?? {} },
    errors: { ...input.errors, ...settings.errors },
  };
}
