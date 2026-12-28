import { expect, test } from "vitest";

import { typeFindings } from "../../src/check/type-findings.js";

test("a task that names its tools more times than a call takes arguments has every reference", async () => {
  const references = Array.from({ length: 200_000 }, (_, index) => ({ alias: "list", line: index + 2, column: 1 }));
  const job = { source: "", input: {}, output: {}, tools: [{ alias: "list", description: "" }] };
  const checked = [{ declarations: "", untyped: [], problems: [], references }];
  const found = await typeFindings([{ directory: "tasks/a", job, at: () => ({}) }], () => Promise.resolve(checked));
  expect(found.references).toHaveLength(200_000);
  expect(found.references.at(-1)).toEqual({ file: "tasks/a/task.ts", alias: "list", line: 200_001, column: 1 });
  expect(found.unreferenced).toEqual([]);
});
