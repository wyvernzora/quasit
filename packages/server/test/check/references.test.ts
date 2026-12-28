import { expect, test, vi } from "vitest";

import { apiServer } from "../support/api-workspace.js";
import { at, binding, checked, imports, manifest, object } from "../support/check-workspace.js";

// A check starts a worker that loads the TypeScript compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const topic = object("topic: { type: string }", "topic");
const lookup = {
  "tasks/support/lookup/task.yaml": manifest(topic, topic),
  "tasks/support/lookup/task.ts": imports + "export default (input: Input): Output => input;\n",
};
const used =
  imports +
  "export default async (input: Input, { tools }: Context): Promise<Output> => {\n" +
  "  await tools.lookup(input);\n" +
  '  return tools["lookup"](input);\n' +
  "};\n";
const own = imports + "export default (input: Input, { tools }: Context): Promise<Output> => tools.own(input);\n";
const unused = imports + "export default (input: Input): Output => input;\n";
const two = binding("spare", "support/lookup") + binding("lookup", "support/lookup");

test("the check lists where each task names its tools, and the bindings no code names, without failing", async () => {
  const files = {
    ...lookup,
    "tasks/b/task.yaml": manifest(topic, topic, two),
    "tasks/b/task.ts": used,
    "tasks/a/task.yaml": manifest(topic, topic, two),
    "tasks/a/task.ts": unused,
    "mounts.yaml": "bundle: { path: deps/bundle }\n",
    "deps/bundle/get/task.yaml": manifest(
      topic,
      topic,
      binding("own", "bundle/other") + binding("idle", "bundle/other"),
    ),
    "deps/bundle/get/task.ts": own,
    "deps/bundle/other/task.yaml": manifest(topic, topic),
    "deps/bundle/other/task.ts": unused,
  };
  const answer = await checked((await apiServer(files)).port);
  expect(answer).toMatchObject({ ok: true, diagnostics: [] });
  expect(answer.references).toEqual([
    { file: "deps/bundle/get/task.ts", alias: "own", ...at(own, "own") },
    { file: "tasks/b/task.ts", alias: "lookup", ...at(used, "lookup") },
    { file: "tasks/b/task.ts", alias: "lookup", ...at(used, '"lookup"') },
  ]);
  expect(answer.unreferenced).toEqual([
    { file: "deps/bundle/get/task.yaml", alias: "idle" },
    { file: "tasks/a/task.yaml", alias: "lookup" },
    { file: "tasks/a/task.yaml", alias: "spare" },
    { file: "tasks/b/task.yaml", alias: "spare" },
  ]);
});

test("a task refused for a use of its tools is not ok and still lists its unreferenced bindings", async () => {
  const keys =
    imports +
    "export default (input: Input, { tools }: Context): Output => ({ topic: Object.keys(tools)[0] ?? '' });\n";
  const files = { ...lookup, "tasks/a/task.yaml": manifest(topic, topic, two), "tasks/a/task.ts": keys };
  const answer = await checked((await apiServer(files)).port);
  expect(answer).toMatchObject({
    ok: false,
    diagnostics: [{ file: "tasks/a/task.ts", ...at(keys, "tools", "keys("), code: "untraceable" }],
    references: [],
    unreferenced: [
      { file: "tasks/a/task.yaml", alias: "lookup" },
      { file: "tasks/a/task.yaml", alias: "spare" },
    ],
  });
});

test("a tool named through a chain of aliases is referenced and not listed as unreferenced", async () => {
  const chain =
    imports +
    "export default async (input: Input, { tools }: Context): Promise<Output> => {\n" +
    "  const a = tools;\n" +
    "  const b = a;\n" +
    "  const c = b;\n" +
    "  return c.lookup(input);\n" +
    "};\n";
  const files = { ...lookup, "tasks/a/task.yaml": manifest(topic, topic, two), "tasks/a/task.ts": chain };
  const answer = await checked((await apiServer(files)).port);
  expect(answer).toMatchObject({ ok: true, diagnostics: [] });
  expect(answer.references).toEqual([{ file: "tasks/a/task.ts", alias: "lookup", ...at(chain, "lookup") }]);
  expect(answer.unreferenced).toEqual([{ file: "tasks/a/task.yaml", alias: "spare" }]);
});
