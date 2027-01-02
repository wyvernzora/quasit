import { expect, test } from "vitest";

import { typescriptTask } from "@quasit/driver-typescript";

const body = "export default (input: Input, context: Context): Output => ({ ...input, n: context.tools });\n";

const load = (source: string) => typescriptTask.prepare({})(source).payload.source;

test.each([
  'import type { Input, Output, Context } from "./types.js";\n',
  'export type { Input } from "./types.js";\ntype Input = object;\ntype Output = object;\ntype Context = object;\n',
])("a statement the compiler erases entirely loads and leaves no module reference: %s", header => {
  const source = load(header + body);
  expect(source).toContain("export default");
  expect(source).not.toContain("types.js");
  expect(source).not.toMatch(/\bimport\b/);
});

test.each([
  'import { type Input, type Output, type Context } from "./types.js";\n',
  'import { Input, Output, Context } from "./types.js";\n',
  'import "./types.js";\ntype Input = object;\ntype Output = object;\ntype Context = object;\n',
])("an import that survives transpilation is refused: %s", header => {
  expect(() => load(header + body)).toThrow("task.ts must be self-contained");
});
