import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import {
  McpServer,
  WebStandardStreamableHTTPServerTransport,
  type CallToolResult,
  type ServerContext,
  type Tool,
} from "@modelcontextprotocol/server";
import { onTestFinished } from "vitest";

import { connectionsOf, type ConnectionDriver } from "@quasit/connections";
import { mcpConnection } from "@quasit/driver-mcp";
import type { JsonObject } from "@quasit/core";

import { secretsOf } from "../../connections/test/secrets.js";

import { secret } from "./server.js";

export interface McpTool {
  definition: Tool;
  call: (args: JsonObject, context: ServerContext) => Promise<CallToolResult> | CallToolResult;
}

export const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

/** Copy the web response to Node. A client that disconnects cancels the body, which ends the SDK stream. */
async function reply(response: Response, out: ServerResponse, onDisconnect: () => void) {
  out.writeHead(response.status, Object.fromEntries(response.headers));
  const reader = response.body?.getReader();
  out.on("close", () => {
    if (!out.writableEnded) {
      onDisconnect();
    }
    void reader?.cancel().catch(() => undefined);
  });
  for (;;) {
    const chunk = await reader?.read().catch(() => undefined);
    if (!chunk || chunk.done) {
      break;
    }
    out.write(chunk.value);
  }
  out.end();
}

function mcpServer(tools: McpTool[], pageSize: number, onList: () => Promise<void>) {
  // The low-level server is needed to page the list. It is the high-level server's own protocol handler.
  const { server } = new McpServer({ name: "policy", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler("tools/list", async ({ params }) => {
    await onList();
    const start = Number(params?.cursor ?? 0);
    const end = start + pageSize;
    const page = tools.slice(start, end).map(tool => tool.definition);
    return { tools: page, ...(end < tools.length && { nextCursor: String(end) }) };
  });
  server.setRequestHandler("tools/call", async ({ params }, context) => {
    const tool = tools.find(candidate => candidate.definition.name === params.name);
    if (!tool) {
      throw new Error("Unknown tool");
    }
    return tool.call((params.arguments ?? {}) as JsonObject, context);
  });
  return server;
}

/**
 * An SDK server over Streamable HTTP on 127.0.0.1, one session per client. It closes when the test finishes. Each page of
 * its tools is answered once `onList` has, and each new client once `onConnect` has.
 */
export async function serveMcp(
  tools: McpTool[],
  { pageSize = 100, port = 0, onList = () => Promise.resolve(), onConnect = () => Promise.resolve<unknown>(0) } = {},
) {
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const received: IncomingMessage["headers"][] = [];
  const disconnected = Promise.withResolvers<boolean>();
  const http = createServer((request, out) => {
    received.push(request.headers);
    void (async () => {
      const id = request.headers["mcp-session-id"];
      let transport = typeof id === "string" ? sessions.get(id) : undefined;
      if (typeof id === "string" && !transport) {
        return void out.writeHead(404).end();
      }
      if (!transport) {
        await onConnect();
        const created = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: session => void sessions.set(session, created),
        });
        await mcpServer(tools, pageSize, onList).connect(created);
        transport = created;
      }
      const url = "http://127.0.0.1" + (request.url ?? "/");
      const headers = request.headers as Record<string, string>;
      const payload = await body(request);
      const init = { method: request.method ?? "GET", headers, ...(payload && { body: payload }) };
      await reply(await transport.handleRequest(new Request(url, init)), out, () => {
        disconnected.resolve(true);
      });
    })();
  });
  http.listen(port, "127.0.0.1");
  await once(http, "listening");
  const stop = async () => {
    http.closeAllConnections();
    http.close();
    await once(http, "close");
  };
  onTestFinished(async () => {
    if (http.listening) {
      await stop();
    }
  });
  const address = http.address() as AddressInfo;
  return {
    received,
    disconnected: disconnected.promise,
    sessions,
    stop,
    port: address.port,
    url: `http://127.0.0.1:${String(address.port)}/mcp`,
  };
}

/** Load one MCP connection named policy with the shared test secret, with what closes it before the test finishes. */
export function openMcp(url: string, header = "Authorization", mcp: ConnectionDriver = mcpConnection) {
  const source = { policy: { driver: "mcp", url, auth: { header, secret: "token" } } };
  const connections = connectionsOf(source, secretsOf({ token: secret }), { mcp });
  onTestFinished(connections.close);
  const [policy] = connections.sources;
  if (!policy) {
    throw new Error("Expected the policy source");
  }
  return { policy, close: connections.close };
}

/** The source of an MCP connection that closes when the test finishes. */
export const connectMcp = (url: string, header?: string) => openMcp(url, header).policy;
