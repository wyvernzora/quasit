import { directoryOf } from "../directory.js";

/** The drivers a new task may have, which are its kind. */
export const kinds = ["typescript", "inference"] as const;

export type Kind = (typeof kinds)[number];

const emptyObject = "  type: object\n  properties: {}\n  additionalProperties: false\n";

const manifest = (driver: string) =>
  "description: Describe what this task does\n" + driver + "input:\n" + emptyObject + "output:\n" + emptyObject;

const typescript = `import type { Context, Input, Output } from "./types.js";

export default async function run(_input: Input, _context: Context): Promise<Output> {
  return {};
}
`;

const texts: Readonly<Record<Kind, Readonly<Record<string, string>>>> = {
  typescript: { "task.yaml": manifest("driver: typescript\n"), "task.ts": typescript },
  inference: {
    // A manifest must name a model; this is the one the driver's documentation shows.
    "task.yaml": manifest("driver: inference\nmodel: openai/gpt-4.1\n"),
    "task.md": "Return an empty object.\n",
  },
};

/** The files a new task starts with, by path: the smallest that pass the check and run with the input `{}`. */
export const newFiles = (task: string, kind: Kind) =>
  new Map(Object.entries(texts[kind]).map(([file, text]) => [directoryOf(task) + "/" + file, text]));
