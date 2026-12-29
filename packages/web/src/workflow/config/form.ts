import type { WriteSettingsBody } from "@quasit/api";

import { edited } from "../../schema-form/edited.js";
import type { Edits, Stored } from "../../schema-form/values.js";
import type { Field } from "../../schema-form/fields.js";
import type { SettingsAnswer, Workflow } from "../../settings/document.js";
import { interval, type Unit } from "../../workflows/words.js";

import { triggerOf } from "./form-trigger.js";
import { editedWorkflow } from "./written.js";

/** A workflow without the ID the server gives it when it is first saved. */
export type WorkflowDraft = Omit<Workflow, "id"> & { readonly id?: string };

/**
 * The Configuration tab's form: the workflow it edits as stored, its `base`, every field as typed, the trigger's kind
 * choosing which fields count, and the edits of the poll's settings, its `with`, and of the input, `inputs` per task.
 */
export interface WorkflowForm {
  /** The saved workflow, a new one's defaults, or the copy of one. */
  readonly base: WorkflowDraft;
  readonly name: string;
  readonly folder: string;
  readonly task: string;
  readonly kind: "poll" | "schedule";
  readonly source: string;
  readonly every: string;
  readonly unit: Unit;
  readonly cron: string;
  readonly zone: string;
  readonly settings: Edits;
  readonly input: Edits;
  readonly inputs?: ReadonlyMap<string, Edits>;
}

/** The fields the form draws, each `undefined` for one JSON text of the whole object. */
export interface FormFields {
  readonly input: readonly Field[] | undefined;
  readonly settings: readonly Field[] | undefined;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** A workflow as the form shows it, not edited yet. */
export function formOf(workflow: WorkflowDraft): WorkflowForm {
  const { source, every, with: settings } = workflow.trigger;
  const schedule = source === "schedule";
  const shown = every === undefined ? { every: "", unit: "s" as const } : interval(every);
  return {
    base: workflow,
    name: workflow.name,
    folder: workflow.folder ?? "",
    task: workflow.task,
    kind: schedule ? "schedule" : "poll",
    source: schedule ? "" : source,
    every: String(shown.every),
    unit: shown.unit,
    cron: schedule ? text(settings?.cron) : "",
    zone: schedule ? text(settings?.timezone) : "",
    settings: {},
    input: {},
  };
}

/** The fixed input the form edits: the base's, unless the task was changed, which starts it from none. */
export const storedInput = (form: WorkflowForm): Stored => (form.task === form.base.task ? form.base.input : undefined);

/** The poll settings the form edits: the base's, while it polls the source the base polls, else none. */
export function storedSettings(form: WorkflowForm): Stored {
  const { source, with: settings } = form.base.trigger;
  return form.kind === "poll" && source !== "schedule" && source === form.source ? settings : undefined;
}

/**
 * The workflow the form writes: its base with the edits, every value not edited written back exactly as stored,
 * a value left out included. JSON that does not parse is an error under its path, such as `input/filters`, and only
 * what is drawn counts: a schedule's form has no poll settings.
 */
export function workflowOf(form: WorkflowForm, fields: FormFields) {
  const shown = formOf(form.base);
  const fresh = form.base.id === undefined;
  const input = edited(storedInput(form), {
    edits: form.input,
    fields: fields.input,
    key: "input",
    fresh: fresh || form.task !== form.base.task,
  });
  const polled = fresh || form.source !== form.base.trigger.source;
  const settings =
    form.kind === "poll"
      ? edited(storedSettings(form), { edits: form.settings, fields: fields.settings, key: "with", fresh: polled })
      : { value: undefined, errors: {} };
  const workflow = editedWorkflow({ form, shown, trigger: triggerOf(form, shown, settings.value), input: input.value });
  return {
    workflow,
    errors: { ...input.errors, ...settings.errors },
  };
}

/** The settings with `workflow` in place of the one with its ID, or added when none has it, a new ID or none yet. */
export function saveBody({ version, settings }: SettingsAnswer, workflow: WorkflowDraft): WriteSettingsBody {
  const workflows = settings.workflows.some(each => each.id === workflow.id)
    ? settings.workflows.map(each => (each.id === workflow.id ? workflow : each))
    : [...settings.workflows, workflow];
  return { version, settings: { ...settings, workflows } };
}

/** The settings without the workflow with `id`. */
export const deleteBody = ({ version, settings }: SettingsAnswer, id: string): WriteSettingsBody => ({
  version,
  settings: { ...settings, workflows: settings.workflows.filter(workflow => workflow.id !== id) },
});
