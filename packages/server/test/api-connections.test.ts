import { expect, test, vi } from "vitest";

import { codes, type JsonObject, QuasitError, type RunEvent } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer } from "@quasit/server";

import { serveMcp, text, type McpTool } from "../../driver-mcp/test/mcp-server.js";
import { secret, serve } from "../../driver-mcp/test/server.js";

import { apiServer, call, settledRun } from "./api-workspace.js";
import { echo, fakeInference, serverWorkspace } from "./server-workspace.js";

// An inference task starts a task worker for its tool call, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const message = (properties: string) =>
  `  type: object\n  properties: { ${properties} }\n  additionalProperties: false\n`;

const classify = {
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

const openTicket = {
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
};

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

const auth = (name: string) => `  auth: { header: Authorization, secret: ${name} }\n`;
const policyConnection = (url: string) => `policy:\n  driver: mcp\n  url: ${url}\n${auth("TOKEN")}`;

/** Start the task through the API and read the run once it has ended. */
async function runThrough(port: number, task: string, input: JsonObject = {}) {
  const started = await call(port, "POST", "/runs", JSON.stringify({ task, input }));
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  const read = await settledRun(port, runId);
  const { run, events } = read.json as { run: { status: string }; events: RunEvent[] };
  return { runId, run, events, texts: started.text + read.text };
}

function invocation(events: readonly RunEvent[], name: string) {
  type Started = Extract<RunEvent, { type: "started" }>;
  const started = events.find((event): event is Started => event.type === "started" && event.name === name);
  const finished = events.find(event => event.type === "finished" && event.invocationId === started?.invocationId);
  return { started, finished };
}

const ended = (events: readonly RunEvent[]) => events.find(event => event.type === "ended");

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
  const steps = [
    { name: "lookup", arguments: { topic: "parcel" } },
    { name: SUBMIT, arguments: { category: "order" } },
  ];
  const files = {
    ...classify,
    ...openTicket,
    "quasit.yaml": "captureConversation: true\n",
    "connections.yaml": `tickets-api:\n  driver: http\n  baseUrl: ${http.origin}\n${auth("TICKETS_TOKEN")}${policyConnection(mcp.url)}`,
  };
  const env = { TICKETS_TOKEN: secret, TOKEN: secret };
  const { port, entries } = await apiServer(files, await createScriptedDriver(steps), env);
  const { run, events, texts } = await runThrough(port, "support/open-ticket", { message: "Where is my parcel?" });
  expect(run.status).toBe("succeeded");
  const root = invocation(events, "support/open-ticket");
  expect(root.finished).toMatchObject({ output: { value: { status: 201, category: "order" } } });

  const body = { message: "Where is my parcel?", category: "order" };
  expect(http.received).toMatchObject([{ method: "POST", url: "/tickets", headers: { authorization: secret } }]);
  expect(JSON.parse(http.received[0]?.body ?? "")).toEqual(body);
  expect(calls).toEqual([{ topic: "parcel" }]);
  expect(mcp.received.every(headers => headers.authorization === secret)).toBe(true);

  const classifier = invocation(events, "support/classify-message").started;
  const turns = events.filter(event => event.type === "message" && event.invocationId === classifier?.invocationId);
  expect(turns.map(event => event.type === "message" && event.message.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "assistant",
    "tool",
  ]);
  const lookup = invocation(events, "policy/lookup");
  expect(lookup.started).toMatchObject({ parentId: classifier?.invocationId, input: { value: { topic: "parcel" } } });
  const wrapped = { content: [{ type: "text", text: "Classify parcel requests as order" }] };
  expect(lookup.finished).toMatchObject({ status: "succeeded", output: { value: wrapped } });
  const request = invocation(events, "tickets-api/request");
  expect(request.started).toMatchObject({ input: { value: { method: "POST", path: "/tickets", body } } });
  expect(request.finished).toMatchObject({ status: "succeeded", output: { value: { status: 201, json: { id: 7 } } } });
  expect(texts).not.toContain("s3cr3t");
  expect(JSON.stringify(entries)).not.toContain("s3cr3t");
});

test("an inference task can bind an MCP tool whose description is longer than a tool description may be", async () => {
  const mcp = await serveMcp([
    {
      definition: { name: "lookup", description: "Look up a policy. ".repeat(300), inputSchema: { type: "object" } },
      call: () => text("unused"),
    },
  ]);
  const files = { ...classify, "connections.yaml": `policy:\n  driver: mcp\n  url: ${mcp.url}\n` };
  const submit = { name: SUBMIT, arguments: { category: "order" } };
  const { port } = await apiServer(files, await createScriptedDriver([submit]));
  const { run, events } = await runThrough(port, "support/classify-message", { message: "Where is my parcel?" });
  expect(run.status).toBe("succeeded");
  expect(invocation(events, "support/classify-message").finished).toMatchObject({
    output: { value: { category: "order" } },
  });
});

test("an unreachable server fails the run as unavailable, which reads back without the secret", async () => {
  const mcp = await serveMcp([]);
  await mcp.stop();
  const files = { ...checkPolicy("tools.lookup(input)"), "connections.yaml": policyConnection(mcp.url) };
  const { port } = await apiServer(files, undefined, { TOKEN: secret });
  const { runId, run, events, texts } = await runThrough(port, "support/check-policy");
  expect(run).toMatchObject({ runId, task: "support/check-policy", status: "failed" });
  expect(ended(events)).toMatchObject({ status: "failed", error: codes.unavailable });
  expect(texts).not.toContain("s3cr3t");
});

test("a task cannot call a connection tool that its manifest does not list", async () => {
  const calls: string[] = [];
  const tool = (name: string): McpTool => ({
    definition: { name, inputSchema: { type: "object" } },
    call: () => {
      calls.push(name);
      return text(name);
    },
  });
  const mcp = await serveMcp([tool("lookup"), tool("delete")]);
  const files = { ...checkPolicy("tools.delete(input)"), "connections.yaml": policyConnection(mcp.url) };
  const { port } = await apiServer(files, undefined, { TOKEN: secret });
  const { run, events } = await runThrough(port, "support/check-policy");
  expect(run.status).toBe("failed");
  expect(ended(events)).toMatchObject({ error: codes.internal });
  // The run listed the server's tools, so the unlisted one was there to be reached.
  expect(mcp.received.length).toBeGreaterThan(0);
  expect(calls).toEqual([]);
});

test("a missing or invalid secret fails start-up with a message that names its variable and quotes no value", async () => {
  const config = `tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n${auth("TOKEN")}`;
  const workspace = await serverWorkspace({ ...echo, "connections.yaml": config });
  /** The failure start-up rejects with. A server that opens is closed and fails the test. */
  async function open(env: Record<string, string>) {
    const opening = openServer({
      workspace,
      memory: true,
      env,
      inference: () => Promise.resolve(fakeInference().driver),
    });
    const failure: unknown = await opening.then(
      server => server.close({ graceMs: 0 }).then(() => new Error("Started")),
      (error: unknown) => error,
    );
    if (!(failure instanceof QuasitError)) throw new Error("Expected a QuasitError");
    return failure;
  }
  const missing = await open({ OTHER: "s3cr3t-other" });
  expect(missing).toMatchObject({
    code: codes.invalid,
    message: "connections.yaml: Environment variable TOKEN for connection tickets-api is missing or empty",
  });
  const invalid = await open({ TOKEN: "s3cr3t\tvalue" });
  expect(invalid).toMatchObject({ code: codes.invalid });
  expect(invalid.message).toContain("TOKEN");
  expect(`${invalid.message}\n${invalid.stack ?? ""}`).not.toContain("s3cr3t");
});
