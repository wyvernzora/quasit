import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { code, inference, metadata, workspace } from "./workspace.js";

it.each([
  ["invalid YAML", "runtime: [", /line 1/],
  ["duplicate key", metadata + "runtime: inference", /unique/],
  ["empty manifest", "", /nonempty/],
  ["non-object", "[]", /object/],
  ["missing description", metadata.replace("Route a ticket", " "), /description/],
  ["unsupported runtime", metadata.replace("typescript", "shell"), /runtime/],
  ["unknown field", metadata + "tool: []", /\/tool/],
  ["missing schema", metadata.split("output:")[0] ?? "", /output/],
  ["non-object schema", metadata.replace("object", "array"), /input/],
  ["unsupported schema", metadata.replace("type: object", "type: object, default: {}"), /input\/default/],
  ["nonfinite", metadata.replace("type: object", "type: object, maxProperties: .inf"), /finite/],
  ["escaping name", metadata + "name: ../x", /name/],
  ["absolute name", metadata + "name: /x", /name/],
  ["windows path", metadata + "name: folder\\x", /name/],
  ["empty segment", metadata + "name: a//b", /name/],
  ["invalid limit", metadata + "limits: { maxDepth: -1 }", /maxDepth/],
  ["noninteger", metadata + "limits: { maxToolCalls: 1.5 }", /maxToolCalls/],
  ["quoted number", metadata + 'limits: { maxTokens: "1" }', /maxTokens/],
  ["unknown limit", metadata + "limits: { timeout: 2 }", /limits\/timeout/],
  ["invalid tools", metadata + "tools: {}", /tools/],
  ["invalid binding", metadata + "tools: [{ alias: x, target: ../outside }]", /target/],
  ["missing alias", metadata + "tools: [{ target: x }]", /alias/],
  ["duplicate aliases", metadata + "tools: [{ alias: a, target: x }, { alias: a, target: y }]", /Duplicate tool/],
  ["reserved alias", metadata + "tools: [{ alias: submit_response, target: x }]", /reserved/],
  ["invalid expected", metadata + "tools: [{ alias: x, target: a, expected: {} }]", /expected\/input/],
  ["model on TypeScript", metadata + "model: test/x", /model/],
  ["missing model", metadata.replace("typescript", "inference"), /model/],
  ["bad reasoning effort", inference + "reasoningEffort: none", /reasoningEffort/],
] as const)("rejects %s with manifest context", async (_, source, problem) => {
  const { catalog, put } = await workspace();
  await put("support/x/task.yaml", source);
  await put("support/x/task.ts", code);
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await expect(result).rejects.toThrow("support/x/task.yaml");
  await expect(result).rejects.toThrow(problem);
});

it.each([
  ["missing metadata", { "task.ts": code }, /task.yaml/],
  ["missing code", { "task.yaml": metadata }, /task.ts/],
  ["wrong code", { "task.yaml": metadata, "task.md": "task" }, /task.ts/],
  ["wrong instructions", { "task.yaml": inference, "task.ts": code }, /task.md/],
  ["conflicting files", { "task.yaml": metadata, "task.md": "task", "task.ts": code }, /both task.ts and task.md/],
  ["empty instructions", { "task.yaml": inference, "task.md": "  \n" }, /task.md.*nonempty/],
  ["invalid UTF-8", { "task.yaml": inference, "task.md": new Uint8Array([255]) }, /task.md.*utf-8/i],
  ["empty TypeScript", { "task.yaml": metadata, "task.ts": " " }, /task.ts.*nonempty/],
] as const)("rejects %s", async (_, files, error) => {
  const { catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) await put("x/" + file, contents);
  await expect(catalog.snapshot()).rejects.toThrow(error);
});

it.each([
  ["export default () => {", /task.ts:1:/],
  ["export const named = () => 1", /default-export/],
  ["export default 123", /default-export/],
  ["export default function* bad() {}", /default-export/],
  ["export default () => 1; export default () => 2;", /Duplicate export/],
  ["import 'node:fs'; export default () => 1", /self-contained/],
  ["export default () => import('node:fs')", /self-contained/],
  ["export * from '../outside'; export default () => 1", /self-contained/],
] as const)("rejects invalid modules before dispatch: %s", async (source, problem) => {
  const { catalog, put } = await workspace();
  await put("x/task.yaml", metadata);
  await put("x/task.ts", source);
  const result = catalog.snapshot();
  await expect(result).rejects.toThrow("x/task.ts");
  await expect(result).rejects.toThrow(problem);
});

it("rejects duplicate logical names across namespaces", async () => {
  const { catalog, put } = await workspace();
  await put("support/a/task.yaml", metadata);
  await put("support/a/task.ts", code);
  await put("b/task.yaml", inference + "name: support/a");
  await put("b/task.md", "Read");
  await expect(catalog.snapshot()).rejects.toThrow("Duplicate task: support/a");
});

it.each(["", "support", "support/task.ts", "support/task.yaml", "support/task.md"])(
  "refuses a symlink at tasks/%s",
  async path => {
    const { root, catalog, put, tasks } = await workspace();
    const outside = join(root, "outside");
    if (path.includes("/")) {
      if (path.endsWith(".yaml")) await put("support/task.ts", code);
      else await put("support/task.yaml", path.endsWith(".md") ? inference : metadata);
      await writeFile(outside, path.endsWith(".yaml") ? metadata : code);
    } else {
      await mkdir(outside);
      if (path) await mkdir(tasks);
    }
    await symlink(outside, join(tasks, path));
    await expect(catalog.snapshot()).rejects.toThrow(/symlink/i);
  },
);

it("rejects a missing catalog, empty leaf and non-file entry", async () => {
  const { tasks, catalog } = await workspace();
  await expect(catalog.snapshot()).rejects.toThrow("tasks");
  await mkdir(join(tasks, "x"), { recursive: true });
  await expect(catalog.snapshot()).rejects.toThrow("x/task.yaml");
  await mkdir(join(tasks, "x/task.yaml"));
  await expect(catalog.snapshot()).rejects.toThrow(/regular file/);
});
