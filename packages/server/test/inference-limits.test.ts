import { expect, onTestFinished, test, vi } from "vitest";

import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { echo, serverWorkspace } from "./server-workspace.js";

/** 70 tool-call turns, more than the old defaults of 64 model requests and 64 turns, then the submission. */
const script = [
  ...Array.from({ length: 70 }, () => ({ name: "lookup", arguments: {} })),
  { name: SUBMIT, arguments: {} },
];

// Each of the 70 calls starts a task worker, which takes several seconds in all on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const defaults = {
  ...echo,
  "tasks/long/task.yaml": [
    "description: Call a tool many times",
    "driver: inference",
    "model: faux/faux-1",
    "input: { type: object }",
    "output: { type: object }",
    "tools: [{ alias: lookup, target: echo }]",
    "",
  ].join("\n"),
  "tasks/long/task.md": "Look it up.\n",
};
const files = { ...defaults, "quasit.yaml": "limits: { maxModelRequests: 1000, maxToolCalls: 1000 }\n" };

test("without quasit.yaml the default ceilings of the engine and the driver let the run finish", async () => {
  const workspace = await serverWorkspace(defaults);
  const server = await openServer({
    workspace,
    memory: true,
    env: {},
    inference: options => createScriptedDriver(script, options),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  await expect(server.engine.invoke("long", {})).resolves.toMatchObject({ output: {} });
});

test("the options derived from the workspace limits let the same run finish", async () => {
  const workspace = await serverWorkspace(files);
  const server = await openServer({
    workspace,
    memory: true,
    env: {},
    inference: options => createScriptedDriver(script, options),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  await expect(server.engine.invoke("long", {})).resolves.toMatchObject({ output: {} });
});
