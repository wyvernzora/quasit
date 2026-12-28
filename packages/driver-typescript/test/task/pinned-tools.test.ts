import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { createEngine, type HostTool } from "@quasit/core";
import { createTypeScriptDriver, typescriptTask } from "@quasit/driver-typescript";

const storage = {
  type: "object",
  properties: { namespace: { type: "string" }, key: { type: "string" } },
  required: ["namespace", "key"],
  additionalProperties: false,
};

test("a task calls a tool whose manifest entry pins part of its input and the tool receives the merged input", async () => {
  const root = await mkdtemp(join(tmpdir(), "quasit-pins-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "tasks", "remember");
  await mkdir(path, { recursive: true });
  await writeFile(
    join(path, "task.yaml"),
    `
driver: typescript
description: Read a note
input: { type: object }
output: { type: object }
tools:
  - { alias: get_note, target: storage/get, with: { namespace: notes } }
  - { alias: get, target: storage/get }
`,
  );
  await writeFile(
    join(path, "task.ts"),
    `export default async (input, { tools }) => ({
      note: await tools.get_note({ key: "a" }),
      plain: await tools.get({ namespace: "own", key: "b" }),
    });`,
  );
  const execute = vi.fn<HostTool["execute"]>(args => Promise.resolve({ ...args }));
  const engine = createEngine({
    tasks: filesystemCatalog({ typescript: typescriptTask }, root),
    drivers: { typescript: createTypeScriptDriver() },
    tools: [
      {
        contract: { name: "storage/get", description: "Read a value", input: storage, output: { type: "object" } },
        execute,
      },
    ],
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  await expect(engine.invoke("remember", {})).resolves.toMatchObject({
    output: { note: { key: "a", namespace: "notes" }, plain: { namespace: "own", key: "b" } },
  });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([
    { key: "a", namespace: "notes" },
    { namespace: "own", key: "b" },
  ]);
});
