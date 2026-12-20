import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { code, metadata, note, workspace } from "./workspace.js";

it.each([
  ["invalid YAML", "driver: [", /line 1/],
  ["duplicate key", metadata + "driver: note", /unique/],
  ["empty manifest", "", /nonempty/],
  ["non-object", "[]", /object/],
  ["missing description", metadata.replace("Route a ticket", " "), /description/],
  ["unsupported driver", metadata.replace("plain", "shell"), /driver/],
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
  ["another driver's key", metadata + "tone: x", /tone/],
] as const)("rejects %s with manifest context", async (_, source, problem) => {
  const { catalog, put } = await workspace();
  await put("support/x/task.yaml", source);
  await put("support/x/task.txt", code);
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await expect(result).rejects.toThrow("support/x/task.yaml");
  await expect(result).rejects.toThrow(problem);
});

it.each([
  ["missing metadata", { "task.txt": code }, /task.yaml/],
  ["missing code", { "task.yaml": metadata }, /task.txt/],
  ["wrong code", { "task.yaml": metadata, "task.note": "task" }, /task.txt/],
  ["wrong instructions", { "task.yaml": note, "task.txt": code }, /task.note/],
  [
    "conflicting files",
    { "task.yaml": metadata, "task.note": "task", "task.txt": code },
    /both task.txt and task.note/,
  ],
  ["empty instructions", { "task.yaml": note, "task.note": "  \n" }, /task.note.*nonempty/],
  ["invalid UTF-8", { "task.yaml": note, "task.note": new Uint8Array([255]) }, /task.note.*utf-8/i],
  ["empty text", { "task.yaml": metadata, "task.txt": " " }, /task.txt.*nonempty/],
] as const)("rejects %s", async (_, files, error) => {
  const { catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) await put("x/" + file, contents);
  await expect(catalog.snapshot()).rejects.toThrow(error);
});

it("rejects duplicate logical names across namespaces", async () => {
  const { catalog, put } = await workspace();
  await put("support/a/task.yaml", metadata);
  await put("support/a/task.txt", code);
  await put("b/task.yaml", note + "name: support/a");
  await put("b/task.note", "Read");
  await expect(catalog.snapshot()).rejects.toThrow("Duplicate task: support/a");
});

it.each(["", "support", "support/task.txt", "support/task.yaml", "support/task.note"])(
  "refuses a symlink at tasks/%s",
  async path => {
    const { root, catalog, put, tasks } = await workspace();
    const outside = join(root, "outside");
    if (path.includes("/")) {
      if (path.endsWith(".yaml")) await put("support/task.txt", code);
      else await put("support/task.yaml", path.endsWith(".note") ? note : metadata);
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
