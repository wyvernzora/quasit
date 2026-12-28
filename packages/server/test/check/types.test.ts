import ts from "typescript";
import { expect, test, vi } from "vitest";

import { apiServer } from "../support/api-workspace.js";
import { at, binding, checked, imports, manifest, object } from "../support/check-workspace.js";
import { inference } from "../support/server-workspace.js";

// A check starts a worker that loads the TypeScript compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const topic = object("topic: { type: string }, scope: { type: string }", "topic");
const text = object("text: { type: string }", "text");
const lookup = {
  "tasks/support/lookup/task.yaml": manifest(topic, text),
  "tasks/support/lookup/task.ts": imports + "export default (input: Input): Output => ({ text: input.topic });\n",
};
const bound = binding("lookup", "support/lookup");
const caller = (name: string, body: string, tools = bound) => ({
  [`tasks/${name}/task.yaml`]: manifest(topic, text, tools),
  [`tasks/${name}/task.ts`]: imports + body,
});
const calling = (call: string, extra = "") =>
  `export default async (input: Input, { tools }: Context): Promise<Output> => {\n${extra}  return ${call};\n};\n`;

const cases = {
  ...caller("alias", calling('tools.lokup({ topic: "a" })')),
  ...caller("shape", calling("tools.lookup({ topic: 1 })")),
  ...caller(
    "result",
    calling("{ text: String(n) }", '  const n: number = (await tools.lookup({ topic: "a" })).text;\n'),
  ),
  ...caller("missing", calling('tools.lookup({ scope: "s" })')),
  ...caller(
    "pinned",
    calling('tools.lookup({ topic: "a", scope: "x" })'),
    binding("lookup", "support/lookup", "with: { scope: s }"),
  ),
  ...caller("export", "export default (input: Input): string => input.topic;\n"),
  ...caller("untraced", calling("{ text: Object.keys(tools).join() }")),
  ...caller(
    "handwritten",
    "interface Mine { id: number }\nexport default (input: Mine) => ({ text: String(input.id) });\n",
  ),
};

test("each type error of a task, and each use of its tools that hides which tool is meant, is a diagnostic in task.ts", async () => {
  const { port } = await apiServer({ ...lookup, ...cases });
  const answer = await checked(port);
  const file = (name: string) => cases[`tasks/${name}/task.ts`] ?? "";
  const expected = (name: string, token: string, code: string, after = "") => ({
    file: `tasks/${name}/task.ts`,
    ...at(file(name), token, after),
    code,
    message: expect.any(String) as string,
  });
  expect(answer.diagnostics).toEqual([
    expected("alias", "lokup", "TS2551"),
    expected("export", "export default", "TS2322"),
    expected("handwritten", "export default", "TS2322"),
    expected("missing", "{ scope", "TS2345"),
    expected("pinned", "scope", "TS2322", "lookup("),
    expected("result", "n:", "TS2322"),
    expected("shape", "topic", "TS2322", "lookup("),
    expected("untraced", "tools", "untraceable", "keys("),
  ]);
  expect(answer.diagnostics[0]?.message).toMatch(/lokup.*lookup/);
  expect(answer.ok).toBe(false);
});

/** The top-level statements of a declarations file, by kind. */
const statements = (declarations: string) =>
  ts.createSourceFile("types.d.ts", declarations, ts.ScriptTarget.ES2022).statements.map(s => ts.SyntaxKind[s.kind]);

test("a clean workspace is ok, with declarations that type-check its tasks, and an inference task's bindings are checked", async () => {
  const files = {
    ...lookup,
    ...caller(
      "pinned",
      calling("tools.lookup({ topic: input.topic })"),
      binding("lookup", "support/lookup", "with: { scope: s }"),
    ),
    "tasks/classify/task.yaml": inference("fake/any", "tools:\n" + bound),
    "tasks/classify/task.md": "Classify.\n",
  };
  const { port } = await apiServer(files);
  const answer = await checked(port);
  expect(answer).toMatchObject({ ok: true, diagnostics: [], unverified: [], unreachable: [], unusable: [] });
  expect(Object.keys(answer.types).sort()).toEqual(["tasks/pinned/types.d.ts", "tasks/support/lookup/types.d.ts"]);
  const pinned = answer.types["tasks/pinned/types.d.ts"] ?? "";
  expect(new Set(statements(pinned))).toEqual(new Set(["TypeAliasDeclaration"]));
  // The bound tool's input keeps `topic` and loses the pinned `scope`, which a call may not send again.
  expect(pinned).toMatch(/type LookupInput = \{\s+topic: string;\s+\};/);
  expect(pinned).toContain(
    'readonly "lookup": (input: LookupInput & { readonly "scope"?: never; }) => Promise<LookupOutput>;',
  );

  const broken = {
    ...files,
    "tasks/classify/task.yaml": inference("fake/any", "tools:\n" + binding("gone", "nowhere")),
  };
  const { port: other } = await apiServer(broken);
  const failed = await checked(other);
  expect(failed.diagnostics).toEqual([
    {
      file: "tasks/classify/task.yaml",
      ...at(broken["tasks/classify/task.yaml"], "alias: gone"),
      code: "unavailable",
      message: "Missing or ambiguous tool: nowhere",
    },
  ]);
  expect(Object.keys(failed.types)).not.toContain("tasks/classify/types.d.ts");
});

test("a mounted TypeScript task is type-checked at its path under the mount, and its types are not returned", async () => {
  const wrong = imports + "export default (input: Input): Output => ({ text: input.missing });\n";
  const files = {
    ...lookup,
    "mounts.yaml": "tickets: { path: vendor/bundle }\n",
    "vendor/bundle/get/task.yaml": manifest(topic, text),
    "vendor/bundle/get/task.ts": wrong,
  };
  const { port } = await apiServer(files);
  const answer = await checked(port);
  expect(answer.diagnostics).toEqual([
    {
      file: "vendor/bundle/get/task.ts",
      ...at(wrong, "missing"),
      code: "TS2339",
      message: expect.any(String) as string,
    },
  ]);
  expect(Object.keys(answer.types)).toEqual(["tasks/support/lookup/types.d.ts"]);
});

test("a task may claim a lease with any JSON value, and the values it claims back are not typed as objects", async () => {
  const claim = binding("claim", "lease/claim");
  const body = (value: string) =>
    calling(
      "{ text: typeof first === 'string' ? first : '' }",
      `  const { claimed } = await tools.claim({ entries: [{ key: "k", value: ${value} }], ttlSeconds: 60 });\n` +
        "  const first: unknown = claimed[0];\n",
    );
  const files = { ...caller("string", body("input.topic"), claim), ...caller("object", body("{ n: 1 }"), claim) };
  const answer = await checked((await apiServer(files)).port);
  expect(answer).toMatchObject({ ok: true, diagnostics: [] });
  const types = answer.types["tasks/string/types.d.ts"] ?? "";
  expect(types).toMatch(/\n {4}value\?: unknown;\n/);
  expect(types).toMatch(/\n {2}claimed: unknown\[\];\n/);
});
