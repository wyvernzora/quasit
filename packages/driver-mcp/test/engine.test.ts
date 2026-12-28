import { expect, it, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";
import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  reportedError,
  RunError,
  type JsonObject,
  type TaskRevision,
  type TaskDriver,
} from "@quasit/core";

import { secretsOf } from "../../connections/test/secrets.js";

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

const task = (args: JsonObject, target: string): TaskRevision => ({
  revision: "v1",
  manifest: {
    name: "support/check-policy",
    description: "Check the policy for a ticket",
    driver: "fake",
    input: { type: "object" },
    output: { type: "object" },
    tools: [{ alias: "policy", target }],
  },
  artifact: { version: 1, payload: args },
});

function engineFor(url: string, args: JsonObject, target = "policy/lookup", run?: TaskDriver["open"]) {
  const config = { policy: { driver: "mcp", url, auth: { header: "Authorization", secret: "token" } } };
  const connections = connectionsOf(config, secretsOf({ token: secret }), { mcp: mcpConnection });
  const open = vi.fn<TaskDriver["open"]>(
    run ??
      ((artifact, _, invocation) =>
        Promise.resolve({ run: () => invocation.call("policy", artifact.payload), dispose: () => Promise.resolve() })),
  );
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([task(args, target)]),
    drivers: { fake: { versions: [1], open, close: () => Promise.resolve() } },
    sources: connections.sources,
    policy: () => true,
    history: { store, capture: () => true },
  });
  const close = async () => {
    await engine.close();
    await connections.close();
  };
  return { engine, store, open, close };
}

it("runs a task that calls an MCP tool and keeps the secret out of the history", async () => {
  const { url } = await serveMcp([tool]);
  const { engine, store, open, close } = engineFor(url, { ticket: "T-7" });
  try {
    const { runId, output } = await engine.invoke("support/check-policy", {});
    const trace = await store.read(runId);
    expect(JSON.stringify(trace)).not.toContain("s3cr3t");
    const wrapped = { content: [{ type: "text", text: "Policy for T-7" }] };
    expect(output).toEqual(wrapped);
    expect(open.mock.calls[0]?.[2].tools).toEqual([expect.objectContaining({ name: "policy", schemaTier: "foreign" })]);
    const started = trace?.events.find(event => event.type === "started" && event.name === "policy/lookup");
    expect(started).toMatchObject({ input: { value: { ticket: "T-7" } } });
    const id = started?.type === "started" ? started.invocationId : undefined;
    const finished = trace?.events.find(event => event.type === "finished" && event.invocationId === id);
    expect(finished).toMatchObject({ status: "succeeded", output: { value: wrapped } });
  } finally {
    await close();
  }
});

it("rejects arguments that the referenced schema does not allow", async () => {
  const { url } = await serveMcp([tool]);
  const { engine, close } = engineFor(url, { ticket: "X-7" });
  try {
    await expect(engine.invoke("support/check-policy", {})).rejects.toMatchObject({ code: codes.invalid });
  } finally {
    await close();
  }
});

it("fails a run as unavailable with a run ID when the server is unreachable", async () => {
  const { stop, url } = await serveMcp([tool]);
  await stop();
  const { engine, store, close } = engineFor(url, { ticket: "T-7" });
  try {
    const error = await engine.invoke("support/check-policy", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RunError);
    const { code, runId } = error as RunError;
    expect(code).toBe(codes.unavailable);
    const trace = await store.read(runId);
    expect(trace?.events.at(-1)).toMatchObject({ type: "ended", error: codes.unavailable });
    expect(JSON.stringify(trace)).not.toContain("s3cr3t");
  } finally {
    await close();
  }
});

it("fails only the runs that bind a listed tool whose schema does not compile", async () => {
  const odd: McpTool = {
    definition: { name: "odd", inputSchema: { type: "object", properties: { x: { type: "string", nullable: true } } } },
    call: () => text("unused"),
  };
  const { url } = await serveMcp([tool, odd]);
  const valid = engineFor(url, { ticket: "T-7" });
  try {
    await expect(valid.engine.invoke("support/check-policy", {})).resolves.toMatchObject({
      output: { content: [{ text: "Policy for T-7" }] },
    });
  } finally {
    await valid.close();
  }
  const invalid = engineFor(url, {}, "policy/odd");
  try {
    await expect(invalid.engine.invoke("support/check-policy", {})).rejects.toMatchObject({ code: codes.unavailable });
  } finally {
    await invalid.close();
  }
});

it("reports an error result's text, without the secret, to the caller and the trace, and a lost server's none", async () => {
  const deny: McpTool = {
    definition: { name: "deny", inputSchema: { type: "object" } },
    call: () => ({ ...text(`Rejected token ${secret} for this ticket`), isError: true }),
  };
  const server = await serveMcp([deny]);
  const reported: unknown[] = [];
  const { engine, store, close } = engineFor(server.url, {}, "policy/deny", (_, __, invocation) =>
    Promise.resolve({
      async run() {
        for (const stop of [false, true]) {
          if (stop) {
            await server.stop();
          }
          const error = await invocation.call("policy", {}).catch((caught: unknown) => caught);
          expect(error).toMatchObject({ code: codes.tool });
          reported.push(reportedError(error));
        }
        return {};
      },
      dispose: () => Promise.resolve(),
    }),
  );
  try {
    const { runId } = await engine.invoke("support/check-policy", {});
    expect(reported).toEqual(["Rejected token [redacted] for this ticket", undefined]);
    const trace = await store.read(runId);
    expect(JSON.stringify(trace)).not.toContain("s3cr3t");
    const failed = trace?.events.filter(event => event.type === "finished" && event.status === "failed");
    expect(failed).toMatchObject([
      { error: codes.tool, errorText: "Rejected token [redacted] for this ticket" },
      { error: codes.tool },
    ]);
    expect(failed?.[1]).not.toHaveProperty("errorText");
  } finally {
    await close();
  }
});
