import type { Route } from "../../routes/hashes.js";
import type { Workflow } from "../../settings/document.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import { setOf, shortName } from "../../tasks/sets.js";
import { everyText, triggerWords, unitSeconds } from "../../workflows/words.js";

import { formOf, type WorkflowDraft, type WorkflowForm } from "./form.js";
import { pollable, startable } from "./schema.js";

/** What a new workflow is opened with: the folder to file it in and the task it starts. */
type Opened = Pick<Route, "folder" | "task">;

/** What tells one new workflow's page from another: every part of the address it is opened with, "" and none apart. */
export const openedKey = ({ folder, task, copy }: Opened & Pick<Route, "copy">) => JSON.stringify([folder, task, copy]);

/** How many parts the server lets a folder have. */
const maxFolderParts = 8;

/** The folder a new workflow is filed in: the one it is opened with, else its task's set as far as a folder goes, "" for unsorted. */
export const filedIn = ({ folder, task = "" }: Opened) =>
  folder ?? setOf(task).split("/").slice(0, maxFolderParts).join("/");

/**
 * A workflow not saved yet: filed in `folder` or else the set of `task`, starting `task` named after it when one is
 * given, else the first task a workflow can start, on a daily schedule, and switched on. Switched to a poll, it polls
 * the first task a workflow can poll every 60 seconds.
 */
export function newForm(opened: Opened, startable: readonly string[], pollable: readonly string[]): WorkflowForm {
  const { task } = opened;
  const folder = filedIn(opened);
  const base: WorkflowDraft = {
    name: task === undefined ? "" : shortName(task) + "-schedule",
    ...(folder !== "" && { folder }),
    task: task ?? startable[0] ?? "",
    trigger: { source: "schedule", with: { cron: "@daily" } },
    enabled: true,
  };
  return { ...formOf(base), source: pollable[0] ?? "", every: "60", unit: "s" };
}

/** The form with `task` chosen: the input typed for the task it leaves kept, and that typed for `task` shown again. */
export function withTask(form: WorkflowForm, task: string): WorkflowForm {
  const inputs = new Map(form.inputs).set(form.task, form.input);
  return { ...form, task, input: inputs.get(task) ?? {}, inputs };
}

/** A copy of a workflow, not saved yet: all of it but its ID, named after it, and switched on. */
export function duplicateForm(workflow: Workflow): WorkflowForm {
  const copy = new Map<string, unknown>(Object.entries(structuredClone(workflow)));
  copy.delete("id");
  copy.set("name", workflow.name + "-copy");
  copy.set("enabled", true);
  return formOf(Object.fromEntries(copy) as unknown as WorkflowDraft);
}

/** What a saved workflow now does, as the toast after a save says it. */
function doesText(workflow: WorkflowDraft) {
  const words = triggerWords(workflow.trigger);
  return "text" in words ? words.text : "runs on the schedule " + words.cron + ", " + words.zone;
}

/** The toast after a save: what the workflow now does, and its folder unless it is unsorted. */
export const savedText = (workflow: WorkflowDraft) =>
  "Saved " +
  workflow.name +
  ". It now " +
  doesText(workflow) +
  (workflow.folder === undefined ? "" : ", in folder " + workflow.folder) +
  ". Applied at once; nothing to publish.";

/** The toast after a new workflow is created. */
export const createdText = (name: string) => "Created " + name + ". It is on. Nothing to publish.";

/** What the browser refuses of a name: none, or one with white space at either end. */
export function nameError(name: string) {
  if (name === "") {
    return "Give the workflow a name.";
  }
  return name.trim() === name ? undefined : "A name can't start or end with a space.";
}

/** The sentence under the Trigger fieldset. */
export function triggerHelp(form: WorkflowForm) {
  const task = shortName(form.task);
  if (form.kind === "schedule") {
    return "Starts " + task + " at the times the expression names.";
  }
  const every = form.every === "" ? "" : " every " + everyText(Number(form.every) * unitSeconds(form.unit));
  return "Polls " + shortName(form.source) + every + " and starts " + task + " each time it returns items.";
}

/** Why a copy starts empty: the settings read hold no workflow with the ID it names. */
export const missingCopy = (id: string | undefined, workflows: readonly Workflow[] | undefined) =>
  id !== undefined && workflows?.some(workflow => workflow.id === id) === false
    ? `There is no workflow ${id} to copy, so this form starts a new one.`
    : undefined;

interface Starting {
  readonly at: Route;
  readonly contracts: ContractsAnswer | undefined;
  readonly read: boolean;
  readonly copied: Workflow | undefined;
}

/** The form a new workflow starts from: a copy of the workflow copied, or one filed and starting as the route says. */
export function startingForm({ at, contracts, read, copied }: Starting) {
  if (!contracts || !read) {
    return undefined;
  }
  if (copied) {
    return duplicateForm(copied);
  }
  return newForm(at, startable(contracts), pollable(contracts));
}
