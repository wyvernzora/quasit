import type { SavedTask, SaveRequest } from "@quasit/api/internal";

export type SavedTool = SavedTask["tools"][number];
type SaveEdit = SaveRequest["edits"][number];
export type ToolEdit = NonNullable<Extract<SaveEdit, { readonly op: "editTask" }>["tools"]>[number];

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

/** What a link leads to, as text that is the same however it is spelled. */
export const targetKey = ({ target }: SavedTool["link"]) => JSON.stringify([target.kind, target.id, target.tool]);

/** What tells a tool from another: a link that leads somewhere is its target, whatever name that was written by. */
const toolText = (tool: EditedTool) =>
  JSON.stringify([
    ...[tool.alias, targetKey(tool.link), tool.link.target.kind === "unresolved" && tool.link.spelling],
    ...[tool.expected, pinnedOf(tool) ?? tool.withText],
  ]);

/** All that is saved of a tool, to be read beside another version of it. */
export const toolJson = (tool: EditedTool) =>
  JSON.stringify(
    { alias: tool.alias, ...tool.link, expected: tool.expected, with: pinnedOf(tool) ?? tool.withText },
    null,
    2,
  );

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

/** Whether a tool leads where the one of its alias in `original` did, whose link an edit then keeps. */
const isKept = (original: readonly SavedTool[], tool: SavedTool) =>
  original.some(each => each.alias === tool.alias && targetKey(each.link) === targetKey(tool.link));

type Tasks = ReadonlyMap<string, SavedTask>;

export const linkToTask = ({ taskId, name }: SavedTask) =>
  ({ spelling: name, target: { kind: "task", id: taskId } }) as const;

/** The tools with each new link to a task under the name that this has in `tasks`, since an edit links it by that. */
export const linkedAnew = (
  original: readonly SavedTool[],
  tools: readonly EditedTool[],
  tasks: Tasks,
): readonly EditedTool[] =>
  tools.map(tool => {
    const task = isKept(original, tool) ? undefined : tasks.get(tool.link.target.id ?? "");
    return task ? { ...tool, link: linkToTask(task) } : tool;
  });

/**
 * What the new links of an edit rest on: the version in `tasks` of each task, and the name of each that is not there,
 * which would link to whatever has that name by now.
 */
export function chosenBy(original: readonly SavedTool[], tools: readonly EditedTool[], tasks: Tasks) {
  const links = tools
    .filter(tool => ["task", "unresolved"].includes(tool.link.target.kind) && !isKept(original, tool))
    .map(({ link }) => ({ name: link.spelling, task: tasks.get(link.target.id ?? "") }));
  const versions = links.flatMap(({ task }) => (task ? [[task.taskId, task.versionId] as const] : []));
  return {
    reads: [...new Map(versions)].map(([taskId, versionId]) => ({ taskId, versionId })),
    absentNames: [...new Set(links.filter(({ task }) => !task).map(({ name }) => name))],
  };
}

/** The whole list of a task's tools as an edit has it: each that leads where it did keeps its link, by its alias. */
export function toolEdits(original: readonly SavedTool[], tools: readonly EditedTool[]): ToolEdit[] {
  return tools.map(tool => {
    const { alias, link, expected } = tool;
    const pinned = pinnedOf(tool) ?? {};
    return {
      ...{ alias, ...(isKept(original, tool) ? { retain: alias } : { select: link.spelling }) },
      ...(expected && { expected }),
      ...(Object.keys(pinned).length > 0 && { with: pinned }),
    };
  });
}

interface Change {
  readonly base: { readonly values: TaskValues };
  readonly values: TaskValues;
}

/** What gives the `changed` fields of the task the values that they have in `values`, and nothing else of it. */
export function taskEdit(taskId: string, { base, values }: Change, changed: readonly (keyof TaskValues)[]): SaveEdit {
  const { tools, ...texts } = Object.fromEntries(changed.map(key => [key, values[key]])) as Partial<TaskValues>;
  return { op: "editTask", taskId, ...texts, ...(tools && { tools: toolEdits(base.values.tools, tools) }) };
}

/** Why values cannot be sent at all: the server takes every text, but what a tool pins only as an object. */
export function unsendable({ tools }: TaskValues) {
  const broken = tools.find(tool => pinnedOf(tool) === undefined);
  return broken && "What is pinned for " + broken.alias + " is not a JSON object. Nothing is saved until it is one.";
}
