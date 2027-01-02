import type { SaveRequest } from "@quasit/api/internal";

import { chosenSet } from "../set-choice.js";

import type { TaskPlace } from "./name.js";

/** The drivers a new task may have, which are its kind. */
export const kinds = ["typescript", "inference"] as const;

export type Kind = (typeof kinds)[number];

const emptyObject = `{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
`;

const typescript = `import type { Context, Input, Output } from "./types.js";

export default async function run(_input: Input, _context: Context): Promise<Output> {
  return {};
}
`;

const texts: Readonly<Record<Kind, { readonly source: string; readonly options: string }>> = {
  typescript: { source: typescript, options: "{}\n" },
  // The driver must be given a model; this is the one its documentation shows.
  inference: { source: "Return an empty object.\n", options: '{\n  "model": "openai/gpt-4.1"\n}\n' },
};

/**
 * What creates a task, and its set if that is new, with the smallest texts that pass the check and run with the input
 * `{}`.
 */
export function newTask(taskId: string, { name, set }: TaskPlace, driver: Kind): SaveRequest["edits"] {
  const { setId, edits } = chosenSet(set);
  const place = { taskId, name, ...(setId !== null && { setId }) };
  const description = "Describe what this task does";
  const schemas = { inputSchemaText: emptyObject, outputSchemaText: emptyObject };
  return [...edits, { op: "createTask", ...place, driver, ...texts[driver], description, ...schemas }];
}
