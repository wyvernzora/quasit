import { type Values, valuesOf, written } from "./field-values.js";
import type { SettingsAnswer, Trigger, Workflow } from "./settings.js";
import { interval, type Unit, unitSeconds } from "./workflow-words.js";
import type { Field } from "./workflow-schema.js";

/** The Configuration tab's form: every field as typed, the trigger's kind choosing which of its fields count. */
export interface WorkflowForm {
  readonly name: string;
  readonly folder: string;
  readonly task: string;
  readonly kind: "poll" | "schedule";
  readonly source: string;
  readonly every: string;
  readonly unit: Unit;
  readonly cron: string;
  readonly zone: string;
  /** A poll's settings, its trigger's `with`. */
  readonly settings: Values;
  readonly input: Values;
}

/** The fields the form makes from schemas, each `undefined` when the contracts do not list the task. */
export interface FormFields {
  readonly input: readonly Field[] | undefined;
  readonly settings: readonly Field[] | undefined;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** A workflow as the form shows it. */
export function formOf(workflow: Workflow, fields: FormFields): WorkflowForm {
  const { source, every, with: settings } = workflow.trigger;
  const schedule = source === "schedule";
  const shown = every === undefined ? { every: "", unit: "s" as const } : interval(every);
  return {
    name: workflow.name,
    folder: workflow.folder ?? "",
    task: workflow.task,
    kind: schedule ? "schedule" : "poll",
    source: schedule ? "" : source,
    every: String(shown.every),
    unit: shown.unit,
    cron: schedule ? text(settings?.cron) : "",
    zone: schedule ? text(settings?.timezone) : "",
    settings: schedule ? {} : valuesOf(fields.settings ?? [], settings),
    input: valuesOf(fields.input ?? [], workflow.input),
  };
}

/** A workflow without the ID the server gives it when it is first saved. */
export type WorkflowDraft = Omit<Workflow, "id"> & { readonly id?: string };

const filled = (value: Record<string, unknown>) => (Object.keys(value).length ? value : undefined);

/**
 * The workflow the form writes over `base`, keeping what the form has no field for: the trigger's `overlap`, any
 * field the server keeps, and the fixed input or poll settings of a task whose schema is not known. A JSON field
 * that does not parse is an error under its path, such as `input/filters`.
 */
export function workflowOf(form: WorkflowForm, fields: FormFields, base?: Workflow) {
  const input = fields.input && written(fields.input, form.input, "input");
  const settings = fields.settings && written(fields.settings, form.settings, "with");
  const seconds = form.every === "" ? undefined : Number(form.every) * unitSeconds(form.unit);
  const kept = base?.trigger.source === form.source ? base.trigger.with : undefined;
  const poll = settings ? filled(settings.value) : kept;
  const trigger: Trigger =
    form.kind === "schedule"
      ? { source: "schedule", with: { cron: form.cron, ...(form.zone !== "" && { timezone: form.zone }) } }
      : { source: form.source, ...(seconds !== undefined && { every: seconds }), ...(poll && { with: poll }) };
  const fixed = input ? filled(input.value) : base?.task === form.task ? base.input : undefined;
  const rest: { -readonly [K in keyof Workflow]?: Workflow[K] } = { enabled: true, ...base };
  delete rest.input;
  delete rest.folder;
  const workflow: WorkflowDraft = {
    ...rest,
    enabled: rest.enabled ?? true,
    name: form.name,
    task: form.task,
    trigger: { ...trigger, ...(base?.trigger.overlap !== undefined && { overlap: base.trigger.overlap }) },
    ...(fixed && { input: fixed }),
    ...(form.folder !== "" && { folder: form.folder }),
  };
  return { workflow, errors: { ...input?.errors, ...settings?.errors } };
}

/** The settings with `workflow` in place of the one with its ID, or added when it has none yet. */
export function saveBody({ version, settings }: SettingsAnswer, workflow: WorkflowDraft) {
  const workflows =
    workflow.id === undefined
      ? [...settings.workflows, workflow]
      : settings.workflows.map(each => (each.id === workflow.id ? workflow : each));
  return { version, settings: { ...settings, workflows } };
}

/** The settings without the workflow with `id`. */
export const deleteBody = ({ version, settings }: SettingsAnswer, id: string) => ({
  version,
  settings: { ...settings, workflows: settings.workflows.filter(workflow => workflow.id !== id) },
});
