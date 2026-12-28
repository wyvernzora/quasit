import { expect, test } from "vitest";

import { metadata, workspace } from "../support/workspace.js";

const body = "export default (input: Input, context: Context): Output => ({ ...input, n: context.tools });\n";

/** Load `source` as the only task's `task.ts`, resolving with its compiled module or rejecting as the catalog does. */
async function load(source: string) {
  const { catalog, put } = await workspace();
  await put("x/task.yaml", metadata);
  await put("x/task.ts", source);
  const { tasks } = await catalog.snapshot();
  return tasks.get("x")?.artifact.payload.source;
}

test.each([
  'import type { Input, Output, Context } from "./types.js";\n',
  'import type * as types from "./types.js";\ntype Input = types.Input;\ntype Output = types.Output;\ntype Context = types.Context;\n',
  'import type Input from "./types.js";\ntype Output = object;\ntype Context = object;\n',
  'export type { Input } from "./types.js";\ntype Input = object;\ntype Output = object;\ntype Context = object;\n',
])("a statement the compiler erases entirely loads and leaves no module reference: %s", async header => {
  const source = await load(header + body);
  expect(source).toContain("export default");
  expect(source).not.toContain("types.js");
  expect(source).not.toMatch(/\bimport\b/);
});

test.each([
  'import { type Input, type Output, type Context } from "./types.js";\n',
  'import { type Input } from "./types.js";\ntype Output = object;\ntype Context = object;\n',
  'import { Input, type Output, type Context } from "./types.js";\n',
  'import { Input, Output, Context } from "./types.js";\n',
  'import * as types from "./types.js";\ntype Input = types.Input;\ntype Output = object;\ntype Context = object;\n',
  'import "./types.js";\ntype Input = object;\ntype Output = object;\ntype Context = object;\n',
])("an import that survives transpilation is refused: %s", async header => {
  await expect(load(header + body)).rejects.toThrow("x/task.ts: task.ts must be self-contained");
});
