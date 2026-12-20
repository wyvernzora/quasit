import { expect, test } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";
import { SUBMIT } from "@quasit/driver-inference";

import { serveMcp, text } from "../../connections/test/mcp-server.js";
import { secret, serve } from "../../connections/test/server.js";

import { historyText, runIn, runWorkspace } from "./run-workspace.js";

const message = (properties: string) =>
  `  type: object\n  properties: { ${properties} }\n  additionalProperties: false\n`;

const tasks = {
  "tasks/support/open-ticket/task.yaml": `description: Classify a message and open a ticket for it
driver: typescript
input:
${message("message: { type: string }")}
output:
${message("status: { type: integer }, category: { type: string }")}
tools:
  - alias: classify
    target: support/classify-message
  - alias: tickets
    target: tickets-api/request
`,
  "tasks/support/open-ticket/task.ts": `export default async function openTicket(input, { tools }) {
  const { category } = await tools.classify(input);
  const body = { message: input.message, category };
  const response = await tools.tickets({ method: "POST", path: "/tickets", body });
  return { status: response.status, category };
}
`,
  "tasks/support/classify-message/task.yaml": `description: Classify a message using the policy
driver: inference
model: faux/faux-1
input:
${message("message: { type: string }")}
output:
${message("category: { type: string, enum: [order, general] }")}
tools:
  - alias: lookup
    target: policy/lookup
`,
  "tasks/support/classify-message/task.md": "Look up the policy, then classify the message.\n",
};

const steps = [
  { name: "lookup", arguments: { topic: "parcel" } },
  { name: SUBMIT, arguments: { category: "order" } },
];

function call(events: readonly RunEvent[], name: string) {
  type Started = Extract<RunEvent, { type: "started" }>;
  const started = events.find((event): event is Started => event.type === "started" && event.name === name);
  const finished = events.find(event => event.type === "finished" && event.invocationId === started?.invocationId);
  return { started, finished };
}

test("a parent task classifies through MCP, writes over HTTP and leaves a full trace without the secret", async () => {
  const http = await serve((_, response) => {
    response.writeHead(201, { "content-type": "application/json" }).end('{"id":7}');
  });
  const calls: JsonObject[] = [];
  const mcp = await serveMcp([
    {
      definition: { name: "lookup", inputSchema: { type: "object", properties: { topic: { type: "string" } } } },
      call: args => {
        calls.push(args);
        return text("Classify parcel requests as order");
      },
    },
  ]);
  const auth = (name: string) => `  auth: { header: Authorization, secret: ${name} }\n`;
  const workspace = await runWorkspace({
    ...tasks,
    "connections.yaml": `tickets-api:\n  driver: http\n  baseUrl: ${http.origin}\n${auth("TICKETS_TOKEN")}policy:\n  driver: mcp\n  url: ${mcp.url}\n${auth("POLICY_TOKEN")}`,
  });
  const env = { TICKETS_TOKEN: secret, POLICY_TOKEN: secret };
  const input = '{"message":"Where is my parcel?"}';
  const result = await runIn(workspace, ["support/open-ticket", input, "--chat"], { env, steps });
  expect(result).toMatchObject({ code: 0, errors: [], models: [["faux/faux-1"]] });
  const { runId, output } = JSON.parse(result.lines.join("")) as { runId: string; output: JsonObject };
  expect(output).toEqual({ status: 201, category: "order" });

  const body = { message: "Where is my parcel?", category: "order" };
  expect(http.received).toMatchObject([{ method: "POST", url: "/tickets", headers: { authorization: secret } }]);
  expect(JSON.parse(http.received[0]?.body ?? "")).toEqual(body);
  expect(calls).toEqual([{ topic: "parcel" }]);
  expect(mcp.received.every(headers => headers.authorization === secret)).toBe(true);

  const events = (await filesystemRunStore(workspace).read(runId))?.events ?? [];
  const classify = call(events, "support/classify-message").started;
  const turns = events.filter(event => event.type === "message" && event.invocationId === classify?.invocationId);
  expect(turns.map(event => event.type === "message" && event.message.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "assistant",
    "tool",
  ]);
  const lookup = call(events, "policy/lookup");
  expect(lookup.started).toMatchObject({ parentId: classify?.invocationId, input: { value: { topic: "parcel" } } });
  const wrapped = { content: [{ type: "text", text: "Classify parcel requests as order" }] };
  expect(lookup.finished).toMatchObject({ status: "succeeded", output: { value: wrapped } });
  const request = call(events, "tickets-api/request");
  expect(request.started).toMatchObject({ input: { value: { method: "POST", path: "/tickets", body } } });
  expect(request.finished).toMatchObject({ status: "succeeded", output: { value: { status: 201, json: { id: 7 } } } });
  expect(await historyText(workspace)).not.toContain("s3cr3t");
  expect(result.lines.join("")).not.toContain("s3cr3t");
}, 60000);

test("an inference task can bind an MCP tool whose description is longer than a tool description may be", async () => {
  const mcp = await serveMcp([
    {
      definition: { name: "lookup", description: "Look up a policy. ".repeat(300), inputSchema: { type: "object" } },
      call: () => text("unused"),
    },
  ]);
  const workspace = await runWorkspace({
    "tasks/support/classify-message/task.yaml": tasks["tasks/support/classify-message/task.yaml"],
    "tasks/support/classify-message/task.md": tasks["tasks/support/classify-message/task.md"],
    "connections.yaml": `policy:\n  driver: mcp\n  url: ${mcp.url}\n`,
  });
  const input = '{"message":"Where is my parcel?"}';
  const submit = { name: SUBMIT, arguments: { category: "order" } };
  const result = await runIn(workspace, ["support/classify-message", input], { steps: [submit] });
  expect(result).toMatchObject({ code: 0, errors: [] });
  expect(JSON.parse(result.lines.join(""))).toMatchObject({ output: { category: "order" } });
}, 60000);
