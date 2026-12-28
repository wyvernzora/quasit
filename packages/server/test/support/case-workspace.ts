import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { onTestFinished, vi } from "vitest";

import { codes, QuasitError, type TaskDriver } from "@quasit/core";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { serveMcp, type McpTool } from "../../../driver-mcp/test/mcp-server.js";

import { connectionSettings, settingsFile, settingsOption } from "./server-workspace.js";
import { classifierSteps } from "./ticket-engine.js";
import { ticketFixture } from "./ticket-fixture.js";
import { ticketWorkspace } from "./ticket-workspace.js";

/**
 * The fixture's tools for the open ticket, published from an MCP server so that a connection named `fixture` names
 * them as the example's tasks do, with `escalate`, which no task binds. `called` holds the name of every tool call it
 * received.
 */
export async function fixtureConnection() {
  const fixture = ticketFixture("open");
  const called: string[] = [];
  const escalate = {
    contract: {
      name: "fixture/escalate",
      description: "Escalate the ticket.",
      input: { type: "object" },
      output: { type: "object" },
    },
    execute: () => Promise.resolve({}),
  };
  const tools = [...fixture.tools, escalate].map((tool): McpTool => {
    const name = tool.contract.name.slice("fixture/".length);
    return {
      definition: {
        name,
        inputSchema: tool.contract.input as McpTool["definition"]["inputSchema"],
        outputSchema: tool.contract.output,
      },
      call: async args => {
        called.push(name);
        return { content: [], structuredContent: await tool.execute(args, new AbortController().signal) };
      },
    };
  });
  return { called, mcp: await serveMcp(tools) };
}

/** A copy of the tickets example with a `fixture` connection to `url`. */
export async function caseWorkspace(url: string) {
  const workspace = await ticketWorkspace();
  await writeFile(join(workspace, settingsFile), connectionSettings(`fixture:\n  driver: mcp\n  url: ${url}\n`));
  return workspace;
}

/**
 * Serve `workspace` with history in memory, the API on a free port and the inference driver given, by default the
 * example's scripted classifier. It is closed when the test finishes.
 */
export async function caseServer(workspace: string, driver?: TaskDriver) {
  const server = await openServer({
    workspace,
    memory: true,
    ...(await settingsOption(workspace)),
    env: {},
    apiPort: 0,
    inference: options => (driver ? Promise.resolve(driver) : createScriptedDriver(classifierSteps, options)),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  if (server.apiPort === undefined) {
    throw new Error("No API port");
  }
  return `http://127.0.0.1:${String(server.apiPort)}`;
}

/** An inference driver whose provider cannot be reached: every task it would run fails to open. */
export const unreachableModel: TaskDriver = {
  versions: [1],
  open: () => Promise.reject(new QuasitError(codes.unavailable, "No provider")),
  close: () => Promise.resolve(),
};

/** Run a client command with its output captured. */
export async function captured(
  command: (args: readonly string[], output: Pick<Console, "log" | "error">) => Promise<number>,
  args: string[],
) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await command(args, output);
  const lines = (calls: unknown[][]) => calls.map(call => String(call[0]));
  return { status, log: lines(output.log.mock.calls), error: lines(output.error.mock.calls) };
}
