import { expect, test } from "vitest";

import { newFiles } from "../../../src/tasks/create/files.js";

const schemas = `input:
  type: object
  properties: {}
  additionalProperties: false
output:
  type: object
  properties: {}
  additionalProperties: false
`;

test("a new TypeScript task is a manifest and a function that returns an empty object, in its set's directory", () => {
  expect([...newFiles("ops/daily/digest", "typescript")]).toEqual([
    ["tasks/ops/daily/digest/task.yaml", "description: Describe what this task does\ndriver: typescript\n" + schemas],
    [
      "tasks/ops/daily/digest/task.ts",
      `import type { Context, Input, Output } from "./types.js";

export default async function run(_input: Input, _context: Context): Promise<Output> {
  return {};
}
`,
    ],
  ]);
});

test("a new prompt names a model in its manifest and is one sentence, without a set directly under tasks", () => {
  expect([...newFiles("digest", "inference")]).toEqual([
    [
      "tasks/digest/task.yaml",
      "description: Describe what this task does\ndriver: inference\nmodel: openai/gpt-4.1\n" + schemas,
    ],
    ["tasks/digest/task.md", "Return an empty object.\n"],
  ]);
});
