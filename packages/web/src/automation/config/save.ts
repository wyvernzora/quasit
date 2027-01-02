import type { SettingsChangeRequest } from "@quasit/api/internal";

import { saveToDraft } from "../../draft/save.js";
import { type LiveSettings, settings } from "../../saved/settings.js";
import { choiceError, chosenSet } from "../../tasks/set-choice.js";
import { changeEntry } from "../../automations/change/entry.js";
import { type Fault, liveName } from "../../automations/change/faults.js";
import { endOf, type SaveEnd } from "../../automations/change/save-end.js";
import type { EditedAutomation, LiveAutomation } from "../../automations/live/entries.js";

import { sameJson } from "./conflict.js";
import { nameError } from "./drafts.js";
import { type FormFields, type AutomationDraft, type AutomationForm, automationOf } from "./form.js";

const fieldOfCode = new Map([
  ["automation_name", "name"],
  ["automation_name_taken", "name"],
  ["automation_set", "set"],
  ["schedule_invalid", "cron"],
  ["source_without_items", "source"],
  ["input_without_items", "task"],
  ["input_holds_items", "input"],
  ["input_refused", "input"],
  ["input_incomplete", "input"],
]);

const fieldOfPart = new Map([
  ["name", "name"],
  ["setId", "set"],
  ["taskId", "task"],
  ["producer/cron", "cron"],
  ["producer/timezone", "zone"],
  ["producer/everyMs", "every"],
  ["producer/taskId", "source"],
  ["producer/settings", "with"],
  ["input", "input"],
]);

const fieldOfTask = ({ kind, id }: Fault, { producer }: EditedAutomation) =>
  kind !== "task" ? undefined : producer.kind === "poll" && producer.taskId === id ? "source" : "task";

/** The field that a fault is of, or nothing for what no field holds, or what another automation is broken by. */
function fieldOf(fault: Fault, automation: AutomationDraft) {
  const { code, automationId, change, pointer = "" } = fault;
  if (automationId !== undefined && automationId !== automation.automationId && change === undefined) {
    return undefined;
  }
  const part = pointer.split("/").slice(3).join("/");
  const whole = ["producer/settings", "input"].find(one => part.startsWith(one + "/")) ?? part;
  return fieldOfCode.get(code) ?? fieldOfPart.get(whole) ?? fieldOfTask(fault, automation);
}

const storedAt = (now: LiveSettings | undefined, id: string | undefined) =>
  now?.automations.find(({ automationId }) => automationId === id);

type PlacedAutomation = EditedAutomation & Pick<LiveAutomation, "setId">;

/** What the form edits of an automation. Whether it is on, its page's switch changes, and not the form. */
const editedOf = ({ name, setId, taskId, producer, input }: PlacedAutomation) => ({
  ...{ name, setId, taskId, producer, input },
});

/** The request for the whole automation, which keeps what the form does not show as it is by now. */
function settingOf(
  { name, setId, taskId, producer, input }: PlacedAutomation,
  stored?: LiveAutomation,
): SettingsChangeRequest["changes"][number] {
  const edited = { name, taskId, producer, input, ...(setId !== null && { setId }) };
  if (!stored) {
    return { op: "setAutomation", enabled: true, ...edited };
  }
  const { automationId, enabled, overlap } = stored;
  return { op: "setAutomation", automationId, enabled, overlap, ...edited };
}

/** Whether a browser knows a time zone, which the server's one refusal of a schedule does not tell. None is UTC. */
function isZone(timeZone: string) {
  try {
    return timeZone === "" || Boolean(new Intl.DateTimeFormat("en", { timeZone }));
  } catch {
    return false;
  }
}

/** What the page refuses of a form before anything is sent. */
export function formErrors(form: AutomationForm, fields: FormFields) {
  const name = nameError(form.name);
  const set = choiceError(form.set);
  return {
    ...(name !== undefined && { name }),
    ...(set !== undefined && { set }),
    ...(form.task === "" && { task: "Choose a task." }),
    ...(form.kind === "poll" && form.source === "" && { source: "Choose a task." }),
    ...(form.kind === "schedule" && !isZone(form.zone) && { zone: "There is no time zone of this name." }),
    ...automationOf(form, fields).errors,
  };
}

/** What came of an attempt to save an automation, with the ID of a new one. */
export interface AutomationEnd extends SaveEnd<LiveAutomation> {
  readonly createdId?: string | undefined;
  /** Whether it was sent as one that is on. */
  readonly isOn?: boolean;
}

interface Saving {
  readonly action: string;
  /** Whether its user was told that the automation is on, and so that what is saved goes live. */
  readonly isOn: boolean;
}

/** Save the form over the automation as it was opened, or as a new one that is on. */
export async function saveForm(
  form: AutomationForm,
  fields: FormFields,
  { action, isOn }: Saving,
): Promise<AutomationEnd> {
  const errors = formErrors(form, fields);
  if (Object.keys(errors).length > 0) {
    return { errors };
  }
  const { setId, edits } = chosenSet(form.set);
  const automation = { ...automationOf(form, fields).automation, setId };
  const { base } = form;
  const { automationId } = base;
  const isAsSeen = (stored: LiveAutomation | undefined) =>
    automationId === undefined ||
    (stored !== undefined && [base, automation].some(one => sameJson(editedOf(stored), editedOf(one))));
  let isSentOn = true;
  const changeOf = (now: LiveSettings) => {
    const stored = storedAt(now, automationId);
    isSentOn = stored?.enabled ?? true;
    return isAsSeen(stored) && (isOn || !stored?.enabled)
      ? { intent: "configure" as const, changes: [settingOf(automation, stored)] }
      : undefined;
  };
  const createSet = () => saveToDraft(action, { edits, versions: [] });
  const settled = await changeEntry(action, changeOf, edits.length > 0 ? createSet : undefined);
  const stored = () => storedAt(settings.snapshot().value, automationId);
  if (settled?.state === "conflict" && isAsSeen(stored())) {
    return { errors, refused: "It was switched on meanwhile, so this was not saved. Save it again." };
  }
  const end = endOf(settled, {
    ...{ errors, stored },
    fieldOf: fault => fieldOf(fault, { ...automation, ...(automationId !== undefined && { automationId }) }),
    nameOf: id => (id === automationId ? undefined : liveName(id)),
  });
  return settled?.state === "completed"
    ? { ...end, createdId: settled.answer?.result.created[0] ?? undefined, isOn: isSentOn }
    : end;
}

/** Open `hash` once a write settles, unless the page that sent it is left: the address is not `sent`, or not by it. */
export function goFrom(sent: string, hash: string, isOpen = true) {
  if (isOpen && location.hash === sent) {
    location.hash = hash;
  }
}
