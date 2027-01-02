import type { SavedTask, SaveRequest } from "@quasit/api/internal";

export type SavedTool = SavedTask["tools"][number];
type SaveEdit = SaveRequest["edits"][number];

/** A tool of a task being edited. What is pinned is JSON, so its text is kept beside it once somebody typed it. */
export interface EditedTool extends SavedTool {
  readonly withText?: string;
}

/** What can be edited of a task: its texts, whatever is wrong with them, and its tools. */
export type TaskValues = Pick<
  SavedTask,
  "source" | "options" | "description" | "inputSchemaText" | "outputSchemaText" | "limitsText"
> & { readonly tools: readonly EditedTool[] };

export type TextKey = Exclude<keyof TaskValues, "tools">;

const textLabels: Readonly<Record<TextKey, string>> = {
  source: "Code",
  description: "Description",
  options: "Options",
  limitsText: "Limits",
  inputSchemaText: "Input",
  outputSchemaText: "Output",
};

/** The fields of a task by the names that its page has for them. */
export const fieldLabels: Readonly<Record<keyof TaskValues, string>> = { ...textLabels, tools: "May call" };

const keys = Object.keys(fieldLabels) as (keyof TaskValues)[];

export const valuesOf = (task: SavedTask) =>
  Object.fromEntries(keys.map(key => [key, task[key]])) as unknown as TaskValues;

/** What a link leads to, as text. */
export const targetKey = (target: SavedTool["target"]) =>
  JSON.stringify([target.kind, target.id, "tool" in target ? target.tool : null]);

/** What tells a tool from another. */
const toolText = (tool: EditedTool) =>
  JSON.stringify([tool.alias, targetKey(tool.target), tool.expected, pinnedOf(tool) ?? tool.withText]);

/**
 * All that is saved of a tool, to be read beside another version of it, with the name of what it calls. Two targets can
 * have one name.
 */
export const toolJson = (tool: EditedTool, calls: string) => {
  const { alias, target, expected } = tool;
  return JSON.stringify({ alias, calls, target, expected, with: pinnedOf(tool) ?? tool.withText }, null, 2);
};

const textOf = (values: TaskValues, key: keyof TaskValues) =>
  key === "tools" ? values.tools.map(toolText).join() : values[key];

/** The fields in which two versions differ. */
export const changedKeys = (one: TaskValues, other: TaskValues) =>
  keys.filter(key => textOf(one, key) !== textOf(other, key));

/** The `changed` fields of `values` over `base`, which keeps the rest. */
export const withKeys = (base: TaskValues, values: TaskValues, changed: readonly (keyof TaskValues)[]): TaskValues => ({
  ...base,
  ...Object.fromEntries(changed.map(key => [key, values[key]])),
});

/** The object that a text of JSON is, nothing being none pinned, or `undefined` for a text that is no object. */
export function pinnedIn(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text.trim() || "{}");
    return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : undefined;
  } catch {
    return undefined;
  }
}

export const pinnedText = ({ withText, with: pinned }: Pick<EditedTool, "with" | "withText">) =>
  withText ?? (pinned ? JSON.stringify(pinned, null, 2) : "");

const pinnedOf = (tool: EditedTool) => pinnedIn(pinnedText(tool));

/** The whole list of a task's tools as it is sent, without the texts that were typed. */
const sentTools = (tools: readonly EditedTool[]): SavedTool[] =>
  tools.map(tool => {
    const { alias, target, expected } = tool;
    const pinned = pinnedOf(tool) ?? {};
    return { alias, target, ...(expected && { expected }), ...(Object.keys(pinned).length > 0 && { with: pinned }) };
  });

/** What gives the `changed` fields of the task the values that they have in `values`, and nothing else of it. */
export function taskEdit(taskId: string, values: TaskValues, changed: readonly (keyof TaskValues)[]): SaveEdit {
  const { tools, ...texts } = Object.fromEntries(changed.map(key => [key, values[key]])) as Partial<TaskValues>;
  return { op: "editTask", taskId, ...texts, ...(tools && { tools: sentTools(tools) }) };
}

/** Why values cannot be sent at all: the server takes every text, but what a tool pins only as an object. */
export function unsendable({ tools }: TaskValues) {
  const broken = tools.find(tool => pinnedOf(tool) === undefined);
  return broken && "What is pinned for " + broken.alias + " is not a JSON object. Nothing is saved until it is one.";
}
