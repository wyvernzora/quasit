import { expect, test, vi } from "vitest";

import { RunError, type Engine } from "@quasit/core";

import { apiServer } from "../support/api-workspace.js";
import { at, binding, checked, imports, manifest, object } from "../support/check-workspace.js";
import { echo, put } from "../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const loose = "{ type: object }";
const lookup = {
  "tasks/support/lookup/task.yaml": manifest(object("topic: { type: string }", "topic"), loose),
  "tasks/support/lookup/task.ts": imports + "export default (input: Input): Output => ({ ...input });\n",
};
const task = (name: string, tools: string) => ({
  [`tasks/${name}/task.yaml`]: manifest(loose, loose, tools),
  [`tasks/${name}/task.ts`]: "export default () => ({});\n",
});

/** The code a run of `name` fails with. */
async function runCode(engine: Engine, name: string) {
  try {
    await engine.invoke(name, {});
    return "succeeded";
  } catch (error) {
    return error instanceof RunError ? error.code : "thrown";
  }
}

const failures = {
  missing: [binding("t", "support/nothere"), "alias: t", "unavailable", "Missing or ambiguous tool: support/nothere"],
  pin: [binding("t", "support/lookup", "with: { topic: 1 }"), "{ topic: 1 }", "invalid", "Invalid pinned input: t"],
  lacking: [binding("t", "support/lookup", "with: { nope: x }"), "{ nope: x }", "invalid", "Invalid pinned input: t"],
  expected: [
    binding("t", "support/lookup", "expected: { input: { type: object }, output: { type: object } }"),
    "alias: t",
    "invalid",
    "Incompatible tool: t",
  ],
  revision: [binding("t", "support/lookup", "revision: abc"), "alias: t", "invalid", "Incompatible tool: t"],
  policy: [binding("t", "kv/get"), "alias: t", "tool", "Tool not granted: t"],
  // Two failures in one task, each found.
  twice: [
    binding("t", "support/nothere") + binding("u", "support/lookup", "with: { topic: 1 }"),
    "alias: t",
    "unavailable",
    "",
  ],
} as const;

test("every failing binding of every task is a diagnostic at its entry of tools, with the code its run fails with", async () => {
  const files: Record<string, string> = {
    ...lookup,
    ...Object.fromEntries(
      Object.entries(failures).flatMap(([name, [tools]]) => Object.entries(task("bad/" + name, tools))),
    ),
    ...task("cycle/a", binding("b", "cycle/b")),
    ...task("cycle/b", binding("a", "cycle/a")),
  };
  const { port, server } = await apiServer(files);
  const answer = await checked(port);
  const yaml = (name: string) => files[`tasks/${name}/task.yaml`] ?? "";
  const expected = [];
  for (const [name, [, token, code, message]] of Object.entries(failures)) {
    const file = `tasks/bad/${name}/task.yaml`;
    expect(await runCode(server.engine, "bad/" + name)).toBe(code);
    if (name !== "twice") {
      expected.push({ file, ...at(yaml("bad/" + name), token), code, message });
    }
  }
  const twice = yaml("bad/twice");
  expected.push(
    {
      file: "tasks/bad/twice/task.yaml",
      ...at(twice, "alias: t"),
      code: "unavailable",
      message: "Missing or ambiguous tool: support/nothere",
    },
    {
      file: "tasks/bad/twice/task.yaml",
      ...at(twice, "{ topic: 1 }"),
      code: "invalid",
      message: "Invalid pinned input: u",
    },
  );
  for (const [name, alias] of [
    ["cycle/a", "b"],
    ["cycle/b", "a"],
  ] as const) {
    expect(await runCode(server.engine, name)).toBe("invalid");
    expected.push({
      file: `tasks/${name}/task.yaml`,
      ...at(yaml(name), "alias: " + alias),
      code: "invalid",
      message: "Cyclic tool binding: " + name,
    });
  }
  expect(answer.diagnostics).toEqual(
    expected.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)),
  );
  expect(answer.ok).toBe(false);
  // A task whose bindings fail still gets its types, with those tools typed as unknown.
  expect(answer.types["tasks/bad/missing/types.d.ts"]).toContain('readonly "t": (input: unknown) => Promise<unknown>;');
});

const mounted = {
  "mounts.yaml": "tickets: { path: vendor/bundle }\n",
  "vendor/bundle/get/task.yaml": manifest(loose, loose, binding("t", "support/lookup")),
  "vendor/bundle/get/task.ts": "export default () => ({});\n",
};

test.each([
  [
    "an invalid alias",
    task("x", binding("bad alias", "echo")),
    "tasks/x/task.yaml",
    "Invalid or reserved tool alias at /tools/0/alias",
  ],
  [
    "a target outside a mount's grants",
    mounted,
    "vendor/bundle/get/task.yaml",
    "The tool t binds support/lookup, which is outside tickets/ and the mount's grants",
  ],
  [
    "a task that would be ambiguous with a server tool",
    task("kv/get", ""),
    "tasks/kv/get/task.yaml",
    "The task name kv/get is inside the namespace of the server's own tools",
  ],
])(
  "a workspace that does not load, here for %s, is one diagnostic naming the file, with no types",
  async (_, broken, file, message) => {
    const { port, server, workspace } = await apiServer({ ...echo, ...lookup });
    await put(workspace, broken);
    const answer = await checked(port);
    expect(answer).toEqual({
      ok: false,
      diagnostics: [{ file, code: "invalid", message }],
      unreachable: [],
      unusable: [],
      unverified: [],
      references: [],
      unreferenced: [],
      types: {},
    });
    expect(await runCode(server.engine, "echo")).toBe("invalid");
  },
);

test("a file that does not parse is a diagnostic at the position its parser gives", async () => {
  const { port, workspace } = await apiServer({ ...echo, ...lookup });
  const broken = "export default () => ({ );\n";
  await put(workspace, { "tasks/echo/task.ts": broken });
  const answer = await checked(port);
  expect(answer.diagnostics).toEqual([
    {
      file: "tasks/echo/task.ts",
      ...at(broken, ")", "({ "),
      code: "invalid",
      message: expect.stringMatching(/expected/) as string,
    },
  ]);
  await put(workspace, {
    "tasks/echo/task.ts": echo["tasks/echo/task.ts"],
    "tasks/echo/task.yaml": "description: [\n",
  });
  const yaml = await checked(port);
  expect(yaml.diagnostics).toMatchObject([{ file: "tasks/echo/task.yaml", line: 2, column: 1, code: "invalid" }]);
});
