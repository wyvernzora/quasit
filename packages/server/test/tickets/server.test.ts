import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { serveMcp, type McpTool } from "../../../driver-mcp/test/mcp-server.js";
import { call, settledRun } from "../support/api-workspace.js";
import type { Reference } from "../support/check-workspace.js";
import { connectionSettings, settingsFile } from "../support/server-workspace.js";
import { classifierSteps } from "../support/ticket-engine.js";
import { ticketFixture, type Scenario } from "../support/ticket-fixture.js";
import { ticketWorkspace } from "../support/ticket-workspace.js";

/** Publish the fixture's host tools from an MCP server, so a connection named `fixture` names them as the tasks do. */
async function fixtureServer(id: Scenario) {
  const fixture = ticketFixture(id);
  const tools = fixture.tools.map((tool): McpTool => ({
    definition: {
      name: tool.contract.name.slice("fixture/".length),
      inputSchema: tool.contract.input as McpTool["definition"]["inputSchema"],
      outputSchema: tool.contract.output,
    },
    call: async args => ({ content: [], structuredContent: await tool.execute(args, new AbortController().signal) }),
  }));
  return { fixture, server: await serveMcp(tools) };
}

/** The example's workspace with a `fixture` connection, served with history in memory and the scripted classifier. */
async function ticketServer(id: Scenario) {
  const { fixture, server: mcp } = await fixtureServer(id);
  const workspace = await ticketWorkspace();
  const settings = join(workspace, settingsFile);
  await writeFile(settings, connectionSettings(`fixture:\n  driver: mcp\n  url: ${mcp.url}\n`));
  const server = await openServer({
    workspace,
    memory: true,
    settings,
    env: {},
    apiPort: 0,
    inference: options => createScriptedDriver(classifierSteps, options),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  if (server.apiPort === undefined) {
    throw new Error("No API port");
  }
  return { fixture, server, port: server.apiPort };
}

/** The output the run's root invocation finished with. */
function rootOutput(events: readonly RunEvent[]) {
  const [first] = events;
  const root = first?.type === "started" ? first.invocationId : undefined;
  const finished = events.find(event => event.type === "finished" && event.invocationId === root);
  return finished?.type === "finished" ? finished.output?.value : undefined;
}

test.each([
  ["open", { status: "routed", queue: "orders" }, { version: 2, queue: "orders" }],
  ["closed", { status: "closed" }, { version: 1, queue: undefined }],
] as const)(
  "the %s ticket, started and read through the API, ends as the example says",
  async (id, output, ticket) => {
    const { fixture, server, port } = await ticketServer(id);
    expect(server.history).toBe("memory");
    const started = await call(port, "POST", "/runs", JSON.stringify({ task: "support/route-ticket", input: { id } }));
    expect(started.status).toBe(202);
    const { runId } = started.json as { runId: string };
    const read = await settledRun(port, runId);
    const { run, events } = read.json as { run: JsonObject; events: RunEvent[] };
    expect(run).toMatchObject({ runId, task: "support/route-ticket", status: "succeeded" });
    expect(rootOutput(events)).toEqual(output);
    expect(fixture.current()).toMatchObject(ticket);
    const names = events.flatMap(event => (event.type === "started" ? [event.name] : []));
    expect(names).toContain("fixture/get-ticket");
    expect(names.includes("support/classify-message")).toBe(id === "open");
    const listed = await call(port, "GET", "/runs");
    expect(listed.json).toMatchObject({ runs: [{ runId, status: "succeeded" }] });
  },
  60000,
);

test("the example checks clean against the fixture's tools, with types for each TypeScript task", async () => {
  const { port } = await ticketServer("open");
  const checked = await call(port, "POST", "/check", "{}");
  expect(checked.status).toBe(200);
  const { types, references, ...rest } = checked.json as { types: Record<string, string>; references: Reference[] };
  expect(rest).toEqual({ ok: true, diagnostics: [], unreachable: [], unusable: [], unverified: [], unreferenced: [] });
  expect(references.map(({ file, alias }) => `${file} ${alias}`)).toEqual([
    "tasks/support/get-ticket/task.ts read",
    "tasks/support/look-up-policy/task.ts read",
    "tasks/support/route-if-open/task.ts write",
    "tasks/support/route-ticket/task.ts get",
    "tasks/support/route-ticket/task.ts classify",
    "tasks/support/route-ticket/task.ts route",
  ]);
  expect(Object.keys(types).sort()).toEqual(
    ["get-ticket", "look-up-policy", "route-if-open", "route-ticket"].map(name => `tasks/support/${name}/types.d.ts`),
  );
}, 60000);
