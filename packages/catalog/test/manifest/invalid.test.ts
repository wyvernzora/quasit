import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { code, metadata, note, workspace } from "../support/workspace.js";

it.each([
  ["invalid YAML", "driver: [", /line 1/],
  ["empty manifest", "", /nonempty/],
  ["non-object", "[]", /object/],
  ["missing description", metadata.replace("Route a ticket", " "), /description/],
  ["unsupported driver", metadata.replace("plain", "shell"), /driver/],
  ["unknown field", metadata + "tool: []", /: Unknown field in manifest$/],
  ["non-object schema", metadata.replace("object", "array"), /input/],
  ["unsupported schema", metadata.replace("type: object", "type: object, default: {}"), /input\/default/],
  ["nonfinite", metadata.replace("type: object", "type: object, maxProperties: .inf"), /finite/],
  ["invalid limit", metadata + "limits: { maxDepth: -1 }", /maxDepth/],
  ["unknown limit", metadata + "limits: { timeout: 2 }", /: Unknown field in \/limits$/],
  ["invalid tools", metadata + "tools: {}", /tools/],
  ["invalid binding", metadata + "tools: [{ alias: x, target: ../outside }]", /target/],
  ["duplicate aliases", metadata + "tools: [{ alias: a, target: x }, { alias: a, target: y }]", /Duplicate tool/],
  ["reserved alias", metadata + "tools: [{ alias: submit_response, target: x }]", /reserved/],
  ["invalid expected", metadata + "tools: [{ alias: x, target: a, expected: {} }]", /expected\/input/],
  [
    "YAML alias",
    metadata.replace("input: {", "input: &schema {").replace("output: { type: object }", "output: *schema"),
    /Alias resolution is disabled$/,
  ],
  [
    "non-text key",
    metadata.replace("output: { type: object }", "output: { type: object, properties: { ? [a] : { type: string } } }"),
    /Invalid YAML \(NON_STRING_KEY\) at line 4, column 41$/,
  ],
  ["inherited driver name", metadata.replace("plain", "constructor"), /Expected plain or note at \/driver$/],
  [
    "alias over 64 characters",
    metadata + `tools: [{ alias: ${"a".repeat(65)}, target: x }]`,
    /Invalid or reserved tool alias at \/tools\/0\/alias$/,
  ],
  [
    "pins that are a list",
    metadata + "tools: [{ alias: x, target: a, with: [1] }]",
    /Expected an object at \/tools\/0\/with$/,
  ],
  [
    "unsafe integer limit",
    metadata + "limits: { maxBytes: 9007199254740992 }",
    /Expected a nonnegative safe integer at \/limits\/maxBytes$/,
  ],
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
  ["a duplicate key", "key: FAKE_SECRET\nkey: x\n", "Invalid YAML (DUPLICATE_KEY) at line 2, column 1"],
  ["an unresolved tag", "key: !secret FAKE_SECRET\n", "Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 6"],
] as const)("reports %s by code and position without quoting the file", async (_, source, problem) => {
  const { root, catalog, put } = await workspace();
  await put("x/task.yaml", source);
  await put("x/task.txt", code);
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({
    code: codes.invalid,
    message: join(await realpath(root), "tasks/x/task.yaml: " + problem),
  });
});

it.each([
  [
    "conflicting files",
    { "task.yaml": metadata, "task.note": "task", "task.txt": code },
    /both task.txt and task.note/,
  ],
  ["invalid UTF-8", { "task.yaml": note, "task.note": new Uint8Array([255]) }, /task.note.*utf-8/i],
  ["a NUL byte", { "task.yaml": metadata, "task.txt": "a\0b" }, /task.txt: Expected nonempty text in task.txt$/],
] as const)("rejects %s", async (_, files, error) => {
  const { catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) {
    await put("x/" + file, contents);
  }
  await expect(catalog.snapshot()).rejects.toThrow(error);
});

it.each([
  ["manifest", { "task.txt": code }, "task.yaml: Missing manifest"],
  ["implementation", { "task.yaml": metadata }, "task.txt: Missing implementation for plain"],
] as const)("reports a missing %s at the task file's path alone", async (_, files, problem) => {
  const { root, catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) {
    await put("x/" + file, contents);
  }
  await expect(catalog.snapshot()).rejects.toMatchObject({
    code: codes.invalid,
    message: join(await realpath(root), "tasks/x", problem),
  });
});

it("rejects task files placed directly under tasks/", async () => {
  const { root, catalog, put } = await workspace();
  await put("task.yaml", metadata);
  await put("task.txt", code);
  const tasks = join(await realpath(root), "tasks");
  await expect(catalog.snapshot()).rejects.toMatchObject({
    code: codes.invalid,
    message: join(root, "tasks") + ": Place task files in a named directory under " + tasks,
  });
});

it.each(["", "support", "support/task.yaml"])("refuses a symlink at tasks/%s", async path => {
  const { root, catalog, put, tasks } = await workspace();
  const outside = join(root, "outside");
  if (path.includes("/")) {
    await put("support/task.txt", code);
    await writeFile(outside, metadata);
  } else {
    await mkdir(outside);
    if (path) {
      await mkdir(tasks);
    }
  }
  await symlink(outside, join(tasks, path));
  await expect(catalog.snapshot()).rejects.toThrow(/symlink/i);
});

it("rejects a missing catalog, empty leaf and non-file entry", async () => {
  const { tasks, catalog } = await workspace();
  await expect(catalog.snapshot()).rejects.toThrow("tasks");
  await mkdir(join(tasks, "x"), { recursive: true });
  await expect(catalog.snapshot()).rejects.toThrow("x/task.yaml");
  await mkdir(join(tasks, "x/task.yaml"));
  await expect(catalog.snapshot()).rejects.toThrow(/regular file/);
});
