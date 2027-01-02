import { shortName } from "../../tasks/sets.js";
import { doesText, type EditedAutomation, type LiveTasks, taskName } from "../../automations/live/entries.js";
import { everyText, unitSeconds } from "../../automations/words.js";

import { formOf, type AutomationForm } from "./form.js";
import { isPollable, isStartable, taskOptions } from "./schema.js";

const firstId = (...offered: Parameters<typeof taskOptions>) => taskOptions(...offered)[0]?.id ?? "";

/**
 * An automation not saved yet: starting the task with this ID, named after it and in its set, else the first task an automation can start,
 * on a daily schedule. An ID of "" chooses none. Switched to a poll, it polls the first task an automation can poll
 * every 60 seconds.
 */
export function newForm(taskId: string | undefined, tasks: LiveTasks): AutomationForm {
  const task = tasks?.get(taskId ?? "");
  const base = {
    name: task ? shortName(task.name) + "-schedule" : "",
    setId: task?.setId ?? null,
    taskId: taskId ?? firstId(tasks, isStartable),
    producer: { kind: "schedule" as const, cron: "@daily" },
    input: {},
  };
  return { ...formOf(base), source: firstId(tasks, isPollable), every: "60" };
}

/** The toast after a save: what the automation now does, if it is on. */
export const savedText = (automation: EditedAutomation, tasks: LiveTasks, isOn: boolean) =>
  "Saved " +
  automation.name +
  (isOn ? ". It now " + doesText(automation, tasks) : ". It is off") +
  ". Applied at once; nothing to publish.";

/** The toast after a new automation is created. */
export const createdText = (name: string) => "Created " + name + ". It is on. Nothing to publish.";

/** What the browser refuses of a name: none, or one with a slash or with white space at either end. */
export function nameError(name: string) {
  if (name === "") {
    return "Give the automation a name.";
  }
  if (name.includes("/")) {
    return "A name can't have a slash.";
  }
  return name.trim() === name ? undefined : "A name can't start or end with a space.";
}

/** The sentence under the Trigger fieldset. */
export function triggerHelp(form: AutomationForm, tasks: LiveTasks) {
  const task = taskName(form.task, tasks);
  if (form.kind === "schedule") {
    return "Starts " + task + " at the times the expression names.";
  }
  const every = form.every === "" ? "" : " every " + everyText(Number(form.every) * unitSeconds(form.unit));
  return "Polls " + taskName(form.source, tasks) + every + " and starts " + task + " each time it returns items.";
}
