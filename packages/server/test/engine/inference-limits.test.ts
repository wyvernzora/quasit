import { expect, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { echo, serverWorkspace, settingsOption, withServer } from "../support/server-workspace.js";

/** 70 tool-call turns, more than the old defaults of 64 model requests and 64 turns, then the submission. */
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
};

/** A server over `files`, with the server settings given, on the scripted driver opened with the server's options. */
async function serve(server: JsonObject) {
  const workspace = await serverWorkspace(withServer(files, server));
  const opened = await openServer({
    workspace,
    memory: true,
    ...(await settingsOption(workspace)),
    env: {},
    inference: options => createScriptedDriver(script, options),
  });
  onTestFinished(() => opened.close({ graceMs: 0 }));
  return opened;
}

test("with no limit set, the scripted driver opened with the server's ceilings lets a run of 71 model turns finish", async () => {
  const server = await serve({});
  await expect(server.engine.invoke("long", {})).resolves.toMatchObject({ output: {} });
});

test("a maxModelRequests the settings set below the run's requests stops it, so the run's limits bind the driver's run", async () => {
  const server = await serve({ limits: { maxModelRequests: 10 } });
  await expect(server.engine.invoke("long", {})).rejects.toMatchObject({ code: codes.limit });
});
