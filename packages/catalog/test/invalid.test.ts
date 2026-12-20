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
  ["bad model", inference.replace("test/classifier", "   "), /model/],
  ["bad reasoning effort", inference + "reasoningEffort: none", /reasoningEffort/],
] as const)("rejects %s with manifest context", async (_, source, problem) => {
  const { catalog, put } = await workspace();
  await put("support/x/cell.yaml", source);
  await put("support/x/cell.ts", code);
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await expect(result).rejects.toThrow("support/x/cell.yaml");
  await expect(result).rejects.toThrow(problem);
});

it.each([
  ["missing metadata", { "cell.ts": code }, /cell.yaml/],
  ["missing code", { "cell.yaml": metadata }, /cell.ts/],
  ["wrong code", { "cell.yaml": metadata, "cell.md": "task" }, /cell.ts/],
  ["wrong instructions", { "cell.yaml": inference, "cell.ts": code }, /cell.md/],
  ["conflicting files", { "cell.yaml": metadata, "cell.md": "task", "cell.ts": code }, /both cell.ts and cell.md/],
  ["empty instructions", { "cell.yaml": inference, "cell.md": "  \n" }, /cell.md.*nonempty/],
  ["invalid UTF-8", { "cell.yaml": inference, "cell.md": new Uint8Array([255]) }, /cell.md.*utf-8/i],
  ["empty TypeScript", { "cell.yaml": metadata, "cell.ts": " " }, /cell.ts.*nonempty/],
] as const)("rejects %s", async (_, files, error) => {
  const { catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) await put("x/" + file, contents);
  await expect(catalog.snapshot()).rejects.toThrow(error);
});

it.each([
  ["export default () => {", /cell.ts:1:/],
  ["export const named = () => 1", /default-export/],
  ["export default 123", /default-export/],
  ["export default function* bad() {}", /default-export/],
  ["export default () => 1; export default () => 2;", /Duplicate export/],
  ["import 'node:fs'; export default () => 1", /self-contained/],
  ["export default () => import('node:fs')", /self-contained/],
  ["export * from '../outside'; export default () => 1", /self-contained/],
] as const)("rejects invalid modules before dispatch: %s", async (source, problem) => {
  const { catalog, put } = await workspace();
  await put("x/cell.yaml", metadata);
  await put("x/cell.ts", source);
  const result = catalog.snapshot();
  await expect(result).rejects.toThrow("x/cell.ts");
  await expect(result).rejects.toThrow(problem);
});

it("rejects duplicate logical names across namespaces", async () => {
  const { catalog, put } = await workspace();
  await put("support/a/cell.yaml", metadata);
  await put("support/a/cell.ts", code);
  await put("b/cell.yaml", inference + "name: support/a");
  await put("b/cell.md", "Read");
  await expect(catalog.snapshot()).rejects.toThrow("Duplicate cell: support/a");
});

it.each(["", "support", "support/cell.ts", "support/cell.yaml", "support/cell.md"])(
  "refuses a symlink at cells/%s",
  async path => {
    const { root, catalog, put, cells } = await workspace();
    const outside = join(root, "outside");
    if (path.includes("/")) {
      if (path.endsWith(".yaml")) await put("support/cell.ts", code);
      else await put("support/cell.yaml", path.endsWith(".md") ? inference : metadata);
      await writeFile(outside, path.endsWith(".yaml") ? metadata : code);
    } else {
      await mkdir(outside);
      if (path) await mkdir(cells);
    }
    await symlink(outside, join(cells, path));
    await expect(catalog.snapshot()).rejects.toThrow(/symlink/i);
  },
);

it("rejects a missing catalog, empty leaf and non-file entry", async () => {
  const { cells, catalog } = await workspace();
  await expect(catalog.snapshot()).rejects.toThrow("cells");
  await mkdir(join(cells, "x"), { recursive: true });
  await expect(catalog.snapshot()).rejects.toThrow("x/cell.yaml");
  await mkdir(join(cells, "x/cell.yaml"));
  await expect(catalog.snapshot()).rejects.toThrow(/regular file/);
});
