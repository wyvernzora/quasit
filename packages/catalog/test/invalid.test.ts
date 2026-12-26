import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { code, metadata, note, workspace } from "./workspace.js";

it.each([
  ["invalid YAML", "driver: [", /line 1/],
  ["duplicate key", metadata + "driver: note", /Invalid YAML \(DUPLICATE_KEY\) at line 5, column 1$/],
  ["empty manifest", "", /nonempty/],
  ["non-object", "[]", /object/],
  ["missing description", metadata.replace("Route a ticket", " "), /description/],
  ["unsupported driver", metadata.replace("plain", "shell"), /driver/],
  ["unknown field", metadata + "tool: []", /: Unknown field in manifest$/],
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
  ["unknown limit", metadata + "limits: { timeout: 2 }", /: Unknown field in \/limits$/],
  ["invalid tools", metadata + "tools: {}", /tools/],
  ["invalid binding", metadata + "tools: [{ alias: x, target: ../outside }]", /target/],
  ["missing alias", metadata + "tools: [{ target: x }]", /alias/],
  ["duplicate aliases", metadata + "tools: [{ alias: a, target: x }, { alias: a, target: y }]", /Duplicate tool/],
  ["reserved alias", metadata + "tools: [{ alias: submit_response, target: x }]", /reserved/],
  ["invalid expected", metadata + "tools: [{ alias: x, target: a, expected: {} }]", /expected\/input/],
  ["another driver's key", metadata + "tone: x", /: Unknown field in manifest$/],
  ["scalar manifest", "Route a ticket", /: Expected an object at manifest$/],
  ["null binding", metadata + "tools: [~]", /Expected an object at \/tools\/0$/],
  ["blank description", metadata.replace("Route a ticket", "' '"), /Expected nonempty text at \/description$/],
  ["numeric description", metadata.replace("Route a ticket", "5"), /Expected nonempty text at \/description$/],
  ["nonfinite in a list", metadata + "tools: [.nan]", /Expected JSON-compatible YAML with finite numbers$/],
  [
    "unresolved tag",
    metadata.replace("Route a ticket", "!!binary Um91dGU="),
    /Invalid YAML \(TAG_RESOLVE_FAILED\) at line 1, column 14$/,
  ],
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
    "alias with a space",
    metadata + "tools: [{ alias: a b, target: x }]",
    /Invalid or reserved tool alias at \/tools\/0\/alias$/,
  ],
  [
    "alias over 64 characters",
    metadata + `tools: [{ alias: ${"a".repeat(65)}, target: x }]`,
    /Invalid or reserved tool alias at \/tools\/0\/alias$/,
  ],
  [
    "numeric revision",
    metadata + "tools: [{ alias: x, target: a, revision: 5 }]",
    /Expected nonempty text at \/tools\/0\/revision$/,
  ],
  [
    "pins that are a list",
    metadata + "tools: [{ alias: x, target: a, with: [1] }]",
    /Expected an object at \/tools\/0\/with$/,
  ],
  ["null pins", metadata + "tools: [{ alias: x, target: a, with: ~ }]", /Expected an object at \/tools\/0\/with$/],
  [
    "pins that are text",
    metadata + "tools: [{ alias: x, target: a, with: abc }]",
    /Expected an object at \/tools\/0\/with$/,
  ],
  [
    "unknown expected field",
    metadata +
      "tools: [{ alias: x, target: a, expected: { input: { type: object }, output: { type: object }, error: {} } }]",
    /Unknown field in \/tools\/0\/expected$/,
  ],
  [
    "missing expected output",
    metadata + "tools: [{ alias: x, target: a, expected: { input: { type: object } } }]",
    /Expected a schema at \/tools\/0\/expected\/output$/,
  ],
  [
    "unsafe integer limit",
    metadata + "limits: { maxBytes: 9007199254740992 }",
    /Expected a nonnegative safe integer at \/limits\/maxBytes$/,
  ],
  ["triggers that are not a list", metadata + "triggers: { source: x, every: 1 }", /Expected an array at \/triggers$/],
  ["a null trigger", metadata + "triggers: [~]", /Expected an object at \/triggers\/0$/],
  ["a scalar trigger", metadata + "triggers: [x]", /Expected an object at \/triggers\/0$/],
  [
    "an unknown trigger field",
    metadata + "triggers: [{ source: x, every: 1, cron: '* * * * *' }]",
    /Unknown field in \/triggers\/0$/,
  ],
  [
    "a missing trigger source",
    metadata + "triggers: [{ every: 1 }]",
    /Expected nonempty text at \/triggers\/0\/source$/,
  ],
  [
    "a numeric trigger source",
    metadata + "triggers: [{ source: 5, every: 1 }]",
    /Expected nonempty text at \/triggers\/0\/source$/,
  ],
  [
    "an escaping trigger source",
    metadata + "triggers: [{ source: ../x, every: 1 }]",
    /Invalid name at \/triggers\/0\/source$/,
  ],
  [
    "a null interval",
    metadata + "triggers: [{ source: x, every: ~ }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "an interval of zero",
    metadata + "triggers: [{ source: x, every: 0 }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "a fractional interval",
    metadata + "triggers: [{ source: x, every: 1.5 }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "an interval too long for a timer",
    metadata + "triggers: [{ source: x, every: 2147484 }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "an interval with a unit",
    metadata + "triggers: [{ source: x, every: 1m }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "a quoted interval",
    metadata + 'triggers: [{ source: x, every: "60" }]',
    /Expected an integer from 1 to 2147483 at \/triggers\/0\/every$/,
  ],
  [
    "settings that are a list",
    metadata + "triggers: [{ source: x, every: 1, with: [1] }]",
    /Expected an object at \/triggers\/0\/with$/,
  ],
  [
    "null settings",
    metadata + "triggers: [{ source: x, every: 1, with: ~ }]",
    /Expected an object at \/triggers\/0\/with$/,
  ],
  [
    "settings that are text",
    metadata + "triggers: [{ source: x, every: 1, with: abc }]",
    /Expected an object at \/triggers\/0\/with$/,
  ],
  [
    "a text overlap flag",
    metadata + "triggers: [{ source: x, every: 1, overlap: yes }]",
    /Expected a boolean at \/triggers\/0\/overlap$/,
  ],
  [
    "a null overlap flag",
    metadata + "triggers: [{ source: x, every: 1, overlap: ~ }]",
    /Expected a boolean at \/triggers\/0\/overlap$/,
  ],
  [
    "a numeric trigger id",
    metadata + "triggers: [{ id: 5, source: x, every: 1 }]",
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "an empty trigger id",
    metadata + 'triggers: [{ id: "", source: x, every: 1 }]',
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "a trigger id with capitals",
    metadata + "triggers: [{ id: Main, source: x, every: 1 }]",
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "a trigger id with a slash",
    metadata + "triggers: [{ id: a/b, source: x, every: 1 }]",
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "a trigger id that starts with a hyphen",
    metadata + "triggers: [{ id: -a, source: x, every: 1 }]",
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "a trigger id over 64 characters",
    metadata + "triggers: [{ id: " + "a".repeat(65) + ", source: x, every: 1 }]",
    /Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at \/triggers\/0\/id$/,
  ],
  [
    "an invalid second trigger",
    metadata + "triggers: [{ source: x, every: 1 }, { source: y, every: -1 }]",
    /Expected an integer from 1 to 2147483 at \/triggers\/1\/every$/,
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
  ["an unclosed flow mapping", "key: { a: FAKE_SECRET\n", "Invalid YAML (BAD_INDENT) at line 2, column 1"],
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
  ["a NUL byte", { "task.yaml": metadata, "task.txt": "a\0b" }, /task.txt: Expected nonempty text in task.txt$/],
] as const)("rejects %s", async (_, files, error) => {
  const { catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) await put("x/" + file, contents);
  await expect(catalog.snapshot()).rejects.toThrow(error);
});

it.each([
  ["manifest", { "task.txt": code }, "task.yaml: Missing manifest"],
  ["implementation", { "task.yaml": metadata }, "task.txt: Missing implementation for plain"],
] as const)("reports a missing %s at the task file's path alone", async (_, files, problem) => {
  const { root, catalog, put } = await workspace();
  for (const [file, contents] of Object.entries(files)) await put("x/" + file, contents);
  await expect(catalog.snapshot()).rejects.toMatchObject({
    code: codes.invalid,
    message: join(await realpath(root), "tasks/x", problem),
  });
});

it("rejects task files placed directly under tasks/", async () => {
  const { root, catalog, put } = await workspace();
  await put("task.yaml", metadata + "name: x");
  await put("task.txt", code);
  const tasks = join(await realpath(root), "tasks");
  await expect(catalog.snapshot()).rejects.toMatchObject({
    code: codes.invalid,
    message: join(root, "tasks") + ": Place task files in a named directory under " + tasks,
  });
});

it("rejects a directory with an invalid name even when its manifest declares a valid one", async () => {
  const { root, catalog, put } = await workspace();
  await put("bad name/task.yaml", metadata + "name: good");
  await put("bad name/task.txt", code);
  const tasks = join(await realpath(root), "tasks");
  await expect(catalog.snapshot()).rejects.toMatchObject({
    code: codes.invalid,
    message: join(root, "tasks") + ": Invalid name at " + join(tasks, "bad name"),
  });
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
