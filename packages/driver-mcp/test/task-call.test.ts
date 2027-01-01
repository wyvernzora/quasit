import { expect, it, onTestFinished, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";
import {
  codes,
  evaluateRun,
  inMemoryCatalog,
  type Invocation,
  reportedError,
  type JsonObject,
  type TaskRevision,
  type TaskDriver,
  type ToolPolicy,
} from "@quasit/core";

import { secretsOf } from "../../connections/test/secrets.js";
import { memoryJournal, outline } from "../../core/test/support/journal.js";
import { callOf, callsOf, positionsWith } from "../../core/test/support/recording/observations.js";

import { serveMcp, text, type McpTool } from "./mcp-server.js";
import { secret } from "./server.js";

const reference: McpTool["definition"]["inputSchema"] = {
  type: "object",
  properties: { ticket: { $ref: "#/$defs/ticket" } },
  required: ["ticket"],
  $defs: { ticket: { anyOf: [{ type: "string", pattern: "^T-" }, { type: "integer" }] } },
};
const tool: McpTool = {
  definition: { name: "lookup", description: "Look up a ticket's policy", inputSchema: reference },
  call: args => text("Policy for " + (args.ticket as string)),
};
/** What nothing recorded may hold. It is named here, since a failure prints the lines about its assertion. */
const secretPart = "s3cr3t";
const name = "support/check-policy";
const wrapped = { content: [{ type: "text", text: "Policy for T-7" }] };

const task = (args: JsonObject, target: string): TaskRevision => ({
  revision: "v1",
  manifest: {
    name,
    description: "Check the policy for a ticket",
    driver: "fake",
    input: { type: "object" },
    output: { type: "object" },
    tools: [{ alias: "policy", target }],
  },
  artifact: { version: 1, payload: args },
});

/** A local server of these tools. `asked` has each request for the list and each call, in the order they came. */
async function serveTools(...tools: McpTool[]) {
  const asked: unknown[] = [];
  const noted = tools.map(({ definition, call }): McpTool => {
    return {
      definition,
      call: (args, context) => {
        asked.push({ [definition.name]: args });
        return call(args, context);
      },
    };
  });
  const onList = () => {
    asked.push("list");
    return Promise.resolve();
  };
  return { ...(await serveMcp(noted, { onList })), asked };
}

/** Calls the tool, and tells the evaluator that the task has nothing else to do until it is answered. */
function callPolicy({ call, drained }: Invocation, args: JsonObject) {
  const reply = call("policy", args);
  drained?.();
  return reply;
}

interface Setup {
  readonly target?: string;
  readonly run?: (invocation: Invocation) => Promise<JsonObject>;
  readonly policy?: ToolPolicy;
}

/** Evaluate the task, which calls its tool with `args`. The connections close once that has settled. */
function checkPolicy(url: string, args: JsonObject, setup: Setup = {}) {
  const {
    target = "policy/lookup",
    policy = () => true,
    run = (invocation: Invocation) => callPolicy(invocation, args),
  } = setup;
  const config = { policy: { driver: "mcp", url, auth: { header: "Authorization", secret: "token" } } };
  const connections = connectionsOf(config, secretsOf({ token: secret }), { mcp: mcpConnection });
  const open = vi.fn<TaskDriver["open"]>((_, __, invocation) =>
    Promise.resolve({ run: () => run(invocation), dispose: () => Promise.resolve() }),
  );
  const host = {
    tasks: inMemoryCatalog([task(args, target)]),
    drivers: { fake: { versions: [1], open, close: () => Promise.resolve() } },
    sources: connections.sources,
    policy,
  };
  const { records, ...journal } = memoryJournal();
  const { result, settled } = evaluateRun(host, { task: name, input: {} }, journal);
  // It runs before the server closes, since that was registered first.
  onTestFinished(() => settled.then(() => connections.close()));
  return { records, open, result };
}

it("runs a task that calls an MCP tool and keeps the secret out of what is recorded", async () => {
  const { url, asked, received } = await serveTools(tool);
  const policy = vi.fn<ToolPolicy>(() => true);
  const { records, open, result } = checkPolicy(url, { ticket: "T-7" }, { policy });
  const returned = await result;
  // Before any assertion that would print them.
  expect(JSON.stringify(returned).includes(secretPart)).toBe(false);
  expect(positionsWith(records, secretPart)).toEqual([]);
  expect(returned).toEqual(wrapped);
  expect(asked).toEqual(["list", { lookup: { ticket: "T-7" } }]);
  expect(received.every(({ authorization }) => authorization === secret)).toBe(true);
  expect(policy.mock.calls.map(([, binding, target]) => [binding.alias, target])).toMatchObject([
    ["policy", { kind: "host", contract: { name: "policy/lookup" } }],
  ]);
  expect(open.mock.calls[0]?.[2].tools).toEqual([expect.objectContaining({ name: "policy", schemaTier: "foreign" })]);
  expect(outline(records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 result 0/0 succeeded",
    "4 close 0 succeeded",
  ]);
  const { issue, answer } = callOf(records, "policy/lookup");
  expect(issue).toMatchObject({ position: 2, step: { subject: { alias: "policy" } } });
  expect(issue?.body.input).toEqual({ ticket: "T-7" });
  expect(answer).toMatchObject({ position: 3, body: { status: "succeeded", output: wrapped } });
});

it("rejects arguments that the referenced schema does not allow, and sends nothing for them", async () => {
  const { url, asked } = await serveTools(tool);
  const { records, result } = checkPolicy(url, { ticket: "X-7" });
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  expect(asked).toEqual(["list"]);
  const { issue, answer } = callOf(records, "policy/lookup");
  expect(issue?.body.input).toEqual({ ticket: "X-7" });
  expect(answer?.body).toMatchObject({ status: "failed", error: codes.invalid, chargedBytes: 0 });
});

it("fails a run as unavailable when the server is unreachable", async () => {
  const { stop, url } = await serveTools(tool);
  await stop();
  const { records, open, result } = checkPolicy(url, { ticket: "T-7" });
  await expect(result).rejects.toMatchObject({ code: codes.unavailable });
  expect(positionsWith(records, secretPart)).toEqual([]);
  expect(open).not.toHaveBeenCalled();
  expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
  expect(callOf(records, name).answer?.body).toMatchObject({ status: "failed", error: codes.unavailable });
});

it("reports an error result's text, without the secret, to the caller and the journal, and a lost server's none", async () => {
  const deny: McpTool = {
    definition: { name: "deny", inputSchema: { type: "object" } },
    call: () => ({ ...text(`Rejected token ${secret} for this ticket`), isError: true }),
  };
  const server = await serveTools(deny);
  const caught: unknown[] = [];
  const run = async (invocation: Invocation) => {
    for (const stop of [false, true]) {
      if (stop) {
        await server.stop();
      }
      caught.push(await callPolicy(invocation, {}).catch((error: unknown) => error));
    }
    return {};
  };
  const { records, result } = checkPolicy(server.url, {}, { target: "policy/deny", run });
  await expect(result).resolves.toEqual({});
  expect(positionsWith(records, secretPart)).toEqual([]);
  expect(caught).toMatchObject([{ code: codes.tool }, { code: codes.tool }]);
  const reported = "Rejected token [redacted] for this ticket";
  expect(caught.map(reportedError)).toEqual([reported, undefined]);
  const failed = callsOf(records, "policy/deny").map(({ answer }) => answer?.body);
  expect(failed).toMatchObject([
    { status: "failed", error: codes.tool, errorText: reported },
    { status: "failed", error: codes.tool },
  ]);
  expect(failed[1]).not.toHaveProperty("errorText");
});
