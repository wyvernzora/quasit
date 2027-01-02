import type { NamedTask } from "../saved/members.js";
import type { TaskRow } from "../tasks/entries.js";
import { type LiveTasks, type LiveWorkflow, producerWords } from "../workflows/live/entries.js";
import { wordsText } from "../workflows/words.js";

/** How many boxes a group shows before it offers to show the rest. */
export const boxLimit = 8;

/** The boxes a group shows: all when asked for or when they fit, else the first eight and how many more there are. */
export function cut<T>(items: readonly T[], all: boolean) {
  if (all || items.length <= boxLimit) {
    return { shown: items, hidden: 0 };
  }
  return { shown: items.slice(0, boxLimit), hidden: items.length - boxLimit };
}

/**
 * How the overview describes a workflow that starts the task: its trigger in the workflows list's words, after its
 * state when it starts nothing.
 */
export const starterText = ({ enabled, producer }: LiveWorkflow, tasks: LiveTasks) =>
  (enabled ? "" : "Off, ") + wordsText(producerWords(producer, tasks));

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A workflow's fixed input in brief: its first two fields, an object among them as `{…}`, and `…` for the rest. */
export function inputText(input: Readonly<Record<string, unknown>> | undefined) {
  if (input === undefined) {
    return "";
  }
  const fields = Object.entries(input);
  if (fields.length === 0) {
    return "{}";
  }
  const shown = fields
    .slice(0, 2)
    .map(([key, value]) => key + ": " + (isObject(value) ? "{…}" : JSON.stringify(value)));
  return shown.join(", ") + (fields.length > 2 ? ", …" : "");
}

/** What starts a task on its overview: a workflow that starts it or polls it, the failure settings, or a caller. */
export type Start =
  | { readonly workflow: LiveWorkflow }
  | { readonly poller: LiveWorkflow }
  | { readonly told: true }
  | { readonly caller: NamedTask };

/**
 * What starts a task, from the facts of its row in the list, so the page and the list agree: a workflow that starts
 * the task and polls it too is one that polls it, drawn once, as the list marks it "(polls)".
 */
export const starts = (row: TaskRow): Start[] => [
  ...row.starters
    .filter(starter => !row.pollers.some(({ workflowId }) => workflowId === starter.workflowId))
    .map(workflow => ({ workflow })),
  ...row.pollers.map(poller => ({ poller })),
  ...(row.told ? [{ told: true as const }] : []),
  ...row.callers.map(caller => ({ caller })),
];
