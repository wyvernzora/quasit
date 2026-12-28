import { Client, StreamableHTTPClientTransport, type jsonSchemaValidator } from "@modelcontextprotocol/client";

import type { Credential } from "@quasit/connections";

import { mcpFetch } from "../http/fetch.js";

import { endStreamsOnResponse, failRequestsOnStreamEnd } from "./stream-end.js";

/** The engine validates against the listed contract, so the SDK's own output check accepts everything. */
const engineValidates: jsonSchemaValidator = {
  getValidator: () => data => ({ valid: true, data: data as never, errorMessage: undefined }),
};

/** A response stream that ends is not resumed, whatever retry delay or event ID the server sent. */
const noResumption = {
  maxRetries: 0,
  initialReconnectionDelay: 0,
  maxReconnectionDelay: 0,
  reconnectionDelayGrowFactor: 1,
};

export interface McpLink {
  readonly client: Client;
  /** The client once its handshake completes. Rejects if the handshake fails or the client closes first. */
  readonly ready: Promise<Client>;
}

/**
 * One SDK client, connecting as soon as it is made. Closing it aborts the handshake and every request.
 * The SDK's request timeout bounds `initialize`, and the fetch bounds `notifications/initialized`.
 * A request whose response stream ends before its result arrives fails at once with `streamEndedCode`.
 */
export function mcpLink(endpoint: URL, auth: Credential | undefined, onClose: () => void): McpLink {
  const client = new Client(
    { name: "quasit", version: "0.0.0" },
    { capabilities: {}, logger: {}, jsonSchemaValidator: engineValidates },
  );
  const { fetch, settle, answeredJson } = mcpFetch(endpoint, auth);
  const transport = new StreamableHTTPClientTransport(endpoint, { fetch, reconnectionOptions: noResumption });
  const awaiting = new Set<unknown>();
  endStreamsOnResponse(transport, awaiting, settle);
  failRequestsOnStreamEnd(transport, awaiting, answeredJson);
  const ready = connected(client, transport, onClose);
  return { client, ready };
}

function connected(client: Client, transport: StreamableHTTPClientTransport, onClose: () => void) {
  let closed = false;
  client.onclose = () => {
    closed = true;
    onClose();
  };
  return client.connect(transport).then(
    () => {
      if (closed) {
        throw new Error("Connection closed");
      }
      return client;
    },
    async (error: unknown) => {
      await client.close().catch(() => undefined);
      throw error;
    },
  );
}
