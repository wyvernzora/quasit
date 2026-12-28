import { expect, it, test, vi } from "vitest";

import { codes, type Invocation, type JsonObject, type TaskDriver } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";

import { apiServer } from "../../support/api-workspace.js";
import { inference, serve, serverWorkspace } from "../../support/server-workspace.js";

import { callTool, keyValueFiles, keyValueGrants } from "./key-value-workspace.js";
import { invocation } from "./lease-workspace.js";

// Every call starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A workspace with one inference task `bound` whose only binding is the YAML given. */
async function bound(binding: string) {
  const files = {
    "tasks/bound/task.yaml": inference("fake/model", "tools:\n" + binding),
    "tasks/bound/task.md": "Go.\n",
  };
  return serve(await serverWorkspace(files));
}

it("refuses a key-value binding that pins no string namespace before anything runs", async () => {
  const bindings = [
    ...["get", "set", "delete", "list"].map(tool => `  - alias: unpinned\n    target: kv/${tool}\n`),
    "  - alias: empty\n    target: kv/get\n    with: {}\n",
    "  - alias: other\n    target: kv/set\n    with: { key: fixed }\n",
    "  - alias: number\n    target: kv/list\n    with: { namespace: 5 }\n",
  ];
  for (const binding of bindings) {
    const { server, fake } = await bound(binding);
    await expect(server.engine.invoke("bound", {})).rejects.toMatchObject({ code: codes.tool });
    expect(fake.captured).toEqual([]);
  }
});

it("refuses a pinned namespace that breaks the pattern before anything runs, and takes one at its edges", async () => {
  for (const namespace of ["", "Notes", "-notes", "a".repeat(65), "notes/x", "notes_x"]) {
    const { server, fake } = await bound(
      `  - alias: get\n    target: kv/get\n    with: { namespace: "${namespace}" }\n`,
    );
    await expect(server.engine.invoke("bound", {})).rejects.toMatchObject({ code: codes.invalid });
    expect(fake.captured).toEqual([]);
  }
  for (const namespace of ["a", "0-a", "a".repeat(64)]) {
    const { server } = await bound(keyValueGrants(namespace));
    expect(await server.engine.invoke("bound", {})).toMatchObject({ output: {} });
  }
});

it("refuses every binding that pins quasit/deployment, where the server keeps its deployed commit", async () => {
  for (const tool of ["get", "set", "delete", "list"]) {
    const { server, fake } = await bound(
      `  - alias: ${tool}\n    target: kv/${tool}\n    with: { namespace: quasit/deployment }\n`,
    );
    await expect(server.engine.invoke("bound", {})).rejects.toMatchObject({ code: codes.invalid });
    expect(fake.captured).toEqual([]);
  }
});

it("keeps two namespaces apart in one task, and refuses a call that names a namespace", async () => {
  const { server } = await serve(await serverWorkspace(keyValueFiles));
  await callTool(server, "set", { key: "shared", value: "notes" });
  expect((await callTool(server, "other_get", { key: "shared" })).output).toEqual({ found: false });
  await callTool(server, "other_set", { key: "shared", value: "other" });
  await callTool(server, "other_set", { key: "only-other", value: 1 });
  expect((await callTool(server, "get", { key: "shared" })).output).toEqual({ found: true, value: "notes" });
  expect((await callTool(server, "list", {})).output).toEqual({ entries: [{ key: "shared", value: "notes" }] });
  await callTool(server, "other_delete", { key: "shared" });
  expect((await callTool(server, "other_get", { key: "shared" })).output).toEqual({ found: false });
  expect((await callTool(server, "get", { key: "shared" })).output).toEqual({ found: true, value: "notes" });
  const named: [string, JsonObject][] = [
    ["get", { namespace: "other", key: "only-other" }],
    ["set", { namespace: "other", key: "only-other", value: 2 }],
    ["delete", { namespace: "other", key: "only-other" }],
    ["list", { namespace: "other" }],
  ];
  for (const [tool, input] of named) {
    expect((await callTool(server, tool, input)).code).toBe(codes.invalid);
  }
  expect((await callTool(server, "other_get", { key: "only-other" })).output).toEqual({ found: true, value: 1 });
});

test("an inference task saves a note and lists notes by prefix through pinned tools it sees without a namespace", async () => {
  const files = {
    ...keyValueFiles,
    "tasks/notes/task.yaml": `description: Keep a note
driver: inference
model: faux/faux-1
input: { type: object }
output: { type: object, properties: { done: { type: boolean } }, required: [done], additionalProperties: false }
tools:
  - alias: save_note
    target: kv/set
    with: { namespace: notes }
  - alias: list_notes
    target: kv/list
    with: { namespace: notes }
`,
    "tasks/notes/task.md": "Save a note, list the notes, then report that you are done.\n",
  };
  const steps = [
    { name: "save_note", arguments: { key: "note/1", value: { text: "hello" } } },
    { name: "list_notes", arguments: { prefix: "note/" } },
    { name: SUBMIT, arguments: { done: true } },
  ];
  const scripted = await createScriptedDriver(steps);
  const offered: Invocation["tools"][] = [];
  // Records the tools the driver is given to offer the model.
  const driver: TaskDriver = {
    versions: scripted.versions,
    close: () => scripted.close(),
    open(artifact, contract, invocation) {
      offered.push(invocation.tools);
      return scripted.open(artifact, contract, invocation);
    },
  };
  const { server } = await apiServer(files, driver);
  const { runId, output } = await server.engine.invoke("notes", {});
  expect(output).toEqual({ done: true });
  expect(offered).toHaveLength(1);
  const inputs = Object.fromEntries((offered[0] ?? []).map(tool => [tool.name, tool.input]));
  expect(Object.keys(inputs)).toEqual(["save_note", "list_notes"]);
  for (const input of Object.values(inputs)) {
    expect(Object.keys(input.properties as object)).not.toContain("namespace");
    expect(input.required ?? []).not.toContain("namespace");
  }
  expect((await invocation(server, runId, "kv/list")).finished).toMatchObject({
    status: "succeeded",
    output: { value: { entries: [{ key: "note/1", value: { text: "hello" } }] } },
  });
  expect((await callTool(server, "get", { key: "note/1" })).output).toEqual({ found: true, value: { text: "hello" } });
});
