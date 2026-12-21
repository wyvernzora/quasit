import { expect, onTestFinished, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { echo, serverWorkspace } from "./server-workspace.js";

/** 70 tool-call turns, more than the inference driver's default of 64, then the submission. */
const script = [
  ...Array.from({ length: 70 }, () => ({ name: "lookup", arguments: {} })),
  { name: SUBMIT, arguments: {} },
];

// Each of the 70 calls starts a task worker, which takes several seconds in all on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const files = {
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
  "quasit.yaml": "limits: { maxModelRequests: 1000, maxToolCalls: 1000 }\n",
};

test("the driver's default ceilings cut a run that the workspace limits allow", async () => {
  const workspace = await serverWorkspace(files);
  const server = await openServer({ workspace, memory: true, env: {}, inference: () => createScriptedDriver(script) });
  onTestFinished(() => server.close({ graceMs: 0 }));
  await expect(server.engine.invoke("long", {})).rejects.toMatchObject({ code: codes.limit });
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
