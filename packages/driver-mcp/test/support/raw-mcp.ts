import type { IncomingMessage, ServerResponse } from "node:http";

import { serve } from "../server.js";

export interface RawMessage {
  id?: number;
  method: string;
  params?: { name?: string; requestId?: number };
}

const session = { "mcp-session-id": "raw" };

/** A JSON-RPC result answered as one JSON body. */
export function answer(response: ServerResponse, id: number | undefined, result: object) {
  response.writeHead(200, { "content-type": "application/json", ...session });
  response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
}

/** A JSON-RPC result written as one event on a stream that the server leaves open. */
export function streamAnswer(response: ServerResponse, id: number | undefined, result: object) {
  response.writeHead(200, { "content-type": "text/event-stream", ...session });
  response.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
}

const initialized = {
  protocolVersion: "2025-11-25",
  capabilities: { tools: {} },
  serverInfo: { name: "raw", version: "1.0.0" },
};

/**
 * A hand-written MCP server over 127.0.0.1 that answers the handshake and lists `tools`. `respond` sees
 * each request first, with its POSTed message if any, and returns true when it has answered it. It closes
 * when the test finishes.
 */
export async function serveRaw(
  tools: object[],
  respond: (message: RawMessage, response: ServerResponse, request: IncomingMessage) => boolean,
) {
  const methods: string[] = [];
  const server = await serve((request, response) => {
    const body = server.received.at(-1)?.body;
    const message = (body ? JSON.parse(body) : {}) as RawMessage;
    methods.push(request.method === "POST" ? message.method : (request.method ?? ""));
    if (respond(message, response, request)) {
      return;
    }
    if (message.method === "initialize") {
      answer(response, message.id, initialized);
    } else if (message.method === "tools/list") {
      answer(response, message.id, { tools });
    } else {
      response.writeHead(202).end();
    }
  });
  return { ...server, methods, url: server.origin + "/mcp" };
}
