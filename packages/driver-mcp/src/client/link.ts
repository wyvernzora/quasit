import { Client, StreamableHTTPClientTransport, type jsonSchemaValidator } from "@modelcontextprotocol/client";

import type { Credential, GuardRequest } from "@quasit/connections";

import { mcpFetch } from "../http/fetch.js";

import { endCancelledRequests, endStreamsOnResponse, failRequestsOnStreamEnd } from "./stream-end.js";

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
  /** Closes the client, which aborts its requests, and resolves once none is left on the network. */
  readonly close: () => Promise<void>;
}

/**
 * One SDK client, connecting as soon as it is made. Closing it aborts the handshake and every request.
 * The SDK's request timeout bounds `initialize`, and the fetch bounds `notifications/initialized`.
 * A request whose response stream ends before its result arrives fails at once with `streamEndedCode`.
 */
export function mcpLink(
  endpoint: URL,
  auth: Credential | undefined,
  onClose: () => void,
  guardMessage?: GuardRequest,
): McpLink {
  const client = new Client(
    { name: "quasit", version: "0.0.0" },
    { capabilities: {}, logger: {}, jsonSchemaValidator: engineValidates },
  );
  const { fetch, answered, settle, cancel, answeredJson, close: closeNetwork } = mcpFetch(endpoint, auth, guardMessage);
  const transport = new StreamableHTTPClientTransport(endpoint, { fetch, reconnectionOptions: noResumption });
  const awaiting = new Set<unknown>();
  endStreamsOnResponse(transport, awaiting, { answered, settle });
  failRequestsOnStreamEnd(transport, awaiting, answeredJson);
  const cancellationsSent = endCancelledRequests(transport, cancel);
  const ready = connected(client, transport, onClose);
  const close = async () => {
    // A listener of an abort may close the link before the SDK's own has run, and a closed client cancels nothing.
    await Promise.resolve();
    await client.close().catch(() => undefined);
    await cancellationsSent();
    await closeNetwork();
  };
  return { client, ready, close };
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
