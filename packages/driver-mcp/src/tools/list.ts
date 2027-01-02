import type { Client, Tool } from "@modelcontextprotocol/client";

import type { HostTool, JsonObject } from "@quasit/core";
import { type Credential, ListingError } from "@quasit/connections";

import type { mcpSession } from "../client/session.js";

import { problemOf } from "./problem.js";
import { toolResult, wrappedOutput } from "./result.js";

/** The longest timer Node accepts. The engine's signal ends a call well before it. */
const unbounded = 2147483647;

/** MCP schemas without `$schema` use 2020-12, so the published contract names that dialect. */
function dialect(schema: object): JsonObject {
  const json = schema as JsonObject;
  return "$schema" in json ? json : { $schema: "https://json-schema.org/draft/2020-12/schema", ...json };
}

/** One segment that a catalog binding can name, within the spec's suggested 128 characters. */
const bindable = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/;

/** The longest tool description that an inference task accepts. */
const maxDescription = 4096;

/** A description is advisory text, so a long one is cut, without splitting a surrogate pair. */
function cutDescription(text: string) {
  if (text.length <= maxDescription) {
    return text;
  }
  const cut = /[\uD800-\uDBFF]/.test(text.charAt(maxDescription - 1)) ? maxDescription - 1 : maxDescription;
  return text.slice(0, cut);
}

type Session = ReturnType<typeof mcpSession>;

function hostTool(connection: string, tool: Tool, session: Session, auth: Credential | undefined) {
  const name = connection + "/" + tool.name;
  const input = dialect(tool.inputSchema);
  const output = tool.outputSchema ? dialect(tool.outputSchema) : wrappedOutput;
  const contract = { name, description: cutDescription(tool.description ?? ""), input, output };
  async function execute(args: JsonObject, signal: AbortSignal) {
    const call = { name: tool.name, arguments: args };
    let result;
    try {
      result = await session.use(signal, (client, signal) =>
        client.callTool(call, { signal, timeout: unbounded, toolDefinition: tool }),
      );
    } catch {
      throw new Error("Call failed for " + name);
    }
    return toolResult(name, result, tool.outputSchema !== undefined, auth?.secret);
  }
  // Only the boolean `true` marks the tool. The mark is the server's claim and enforces nothing.
  const readOnly = tool.annotations?.readOnlyHint === true && { readOnly: true as const };
  return { contract, driver: "mcp", schemaTier: "foreign", ...readOnly, execute } satisfies HostTool;
}

/**
 * Ask the server for every page of its tools. A tool whose name cannot be a binding target, or that shares
 * its name with another, is left out, so a binding to it fails as missing. Schemas are not compiled here:
 * the engine compiles each tool a run binds, so one tool whose schema does not compile fails only the runs
 * that bind it. If it is known why the server did not list them, this rejects with a `ListingError`.
 */
export async function listMcpTools(
  connection: string,
  session: Session,
  auth: Credential | undefined,
  signal: AbortSignal,
) {
  const tools = await everyTool(session, signal);
  const counts = nameCounts(tools);
  return tools.flatMap(tool =>
    bindable.test(tool.name) && counts.get(tool.name) === 1 ? [hostTool(connection, tool, session, auth)] : [],
  );
}

async function everyTool(session: Session, signal: AbortSignal) {
  let unlisted: unknown;
  const list = (client: Client, signal: AbortSignal) =>
    client.listTools(undefined, { signal, timeout: unbounded, cacheMode: "bypass" }).catch((error: unknown) => {
      unlisted = error;
      throw error;
    });
  try {
    const { tools } = await session.use(signal, list, { isRepeatable: true });
    return tools;
  } catch (error) {
    // Any other error is one of the handshake, also of the second one if the first session broke.
    const isShaken = error === unlisted;
    const problem = signal.aborted ? undefined : problemOf(error, isShaken);
    throw problem ? new ListingError(problem) : error;
  }
}

function nameCounts(tools: readonly Tool[]) {
  const counts = new Map<string, number>();
  for (const { name } of tools) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}
