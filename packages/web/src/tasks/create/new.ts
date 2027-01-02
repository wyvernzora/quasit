import type { SaveRequest } from "@quasit/api/internal";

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

/** What creates a task with the smallest texts that pass the check and run with the input `{}`. */
export const newTask = (taskId: string, name: string, driver: Kind): SaveRequest["edits"][number] => ({
  ...{ op: "createTask", taskId, name, driver, ...texts[driver], description: "Describe what this task does" },
  ...{ inputSchemaText: emptyObject, outputSchemaText: emptyObject },
});
