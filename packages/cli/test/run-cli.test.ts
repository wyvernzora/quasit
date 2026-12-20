import { expect, test } from "vitest";

import type { JsonObject, RunTree } from "@quasit/core";

import { serveMcp, text, type McpTool } from "../../connections/test/mcp-server.js";
import { secret } from "../../connections/test/server.js";

import { cli, echo, historyText, runWorkspace } from "./run-workspace.js";

function checkPolicy(source: string) {
  return {
    "tasks/support/check-policy/task.yaml": `description: Check the policy
driver: typescript
input: { type: object }
output: { type: object }
tools:
  - alias: lookup
    target: policy/lookup
`,
    "tasks/support/check-policy/task.ts": `export default async (input, { tools }) => ${source};\n`,
  };
}

const connection = (url: string) =>
  `policy:\n  driver: mcp\n  url: ${url}\n  auth: { header: Authorization, secret: TOKEN }\n`;

test("a workspace without connections.yaml runs a task that needs no connection", async () => {
  const workspace = await runWorkspace(echo);
  const { code, stdout, stderr } = await cli(workspace, ["run", "echo", '{"a":1}']);
  expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  const { runId, output } = JSON.parse(stdout) as { runId: string; output: JsonObject };
  expect(output).toEqual({ a: 1 });
  const tree = JSON.parse((await cli(workspace, ["runs", "show", runId])).stdout) as RunTree;
  expect(tree).toMatchObject({ runId, status: "succeeded" });
}, 30000);

test("an unreachable server fails the run as unavailable and the failed run can be shown", async () => {
  const server = await serveMcp([]);
  await server.stop();
  const workspace = await runWorkspace({
    ...checkPolicy("tools.lookup(input)"),
    "connections.yaml": connection(server.url),
  });
  const { code, stdout, stderr } = await cli(workspace, ["run", "support/check-policy"], { TOKEN: secret });
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  const failure = JSON.parse(stderr) as { code: string; runId: string };
  expect(Object.keys(failure).sort()).toEqual(["code", "historyIncomplete", "runId"]);
  expect(failure).toMatchObject({ code: "unavailable", historyIncomplete: false });
  const shown = await cli(workspace, ["runs", "show", failure.runId]);
  expect(shown.code).toBe(0);
  const tree = JSON.parse(shown.stdout) as RunTree;
  expect(tree).toMatchObject({ runId: failure.runId, task: "support/check-policy", status: "failed" });
  expect(tree.error).toBe("unavailable");
  expect(await historyText(workspace)).not.toContain("s3cr3t");
}, 30000);

test("a task cannot call a connection tool that its manifest does not list", async () => {
  const calls: string[] = [];
  const tool = (name: string): McpTool => ({
    definition: { name, inputSchema: { type: "object" } },
    call: () => {
      calls.push(name);
      return text(name);
    },
  });
  const server = await serveMcp([tool("lookup"), tool("delete")]);
  const workspace = await runWorkspace({
    ...checkPolicy("tools.delete(input)"),
    "connections.yaml": connection(server.url),
  });
  const { code, stdout, stderr } = await cli(workspace, ["run", "support/check-policy"], { TOKEN: secret });
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(JSON.parse(stderr)).toMatchObject({ code: "internal" });
  // The run listed the server's tools, so the unlisted one was there to be reached.
  expect(server.received.length).toBeGreaterThan(0);
  expect(calls).toEqual([]);
}, 30000);
