import {
  Client,
  StreamableHTTPClientTransport,
  type jsonSchemaValidator,
  type ProtocolError,
} from "@modelcontextprotocol/client";

import type { Credential } from "@quasit/connections";

import { mcpFetch } from "../http/fetch.js";

/** The engine validates against the listed contract, so the SDK's own output check accepts everything. */
const engineValidates: jsonSchemaValidator = {
  getValidator: () => data => ({ valid: true, data: data as never, errorMessage: undefined }),
};

/** The JSON-RPC error code of a request whose response ended without its result. The SDK uses no such code. */
const streamEnded = -32099;

/** The data of that error, which no server can send, since the SDK keeps an error's data by reference. */
const ended = {};

/** Whether the link itself failed a request because its response ended without its result. */
export const endedWithoutResult = (error: ProtocolError) => error.data === ended;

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
 * A request whose response stream ends before its result arrives fails at once with `streamEnded`.
 */
export function mcpLink(endpoint: URL, auth: Credential | undefined, onClose: () => void): McpLink {
  const client = new Client(
    { name: "quasit", version: "0.0.0" },
    { capabilities: {}, logger: {}, jsonSchemaValidator: engineValidates },
  );
  const { fetch, settle, answeredJson } = mcpFetch(endpoint, auth);
  const transport = new StreamableHTTPClientTransport(endpoint, { fetch, reconnectionOptions: noResumption });
  const awaiting = new Set<unknown>();
  // The client chains this handler before its own, so a response ends its stream as it is delivered.
  transport.onmessage = message => {
    if ("method" in message || !("id" in message)) return;
    awaiting.delete(message.id);
    settle(message.id);
  };
  const send = transport.send.bind(transport);
  // The transport reports a request's stream ending, but the client does not ask, so that request would wait.
  transport.send = (message, options) => {
    if (Array.isArray(message) || !("method" in message && "id" in message)) return send(message, options);
    const { id } = message;
    awaiting.add(id);
    const fail = () => {
      if (!awaiting.delete(id)) return;
      const error = { code: streamEnded, message: "Response ended without a result", data: ended };
      transport.onmessage?.({ jsonrpc: "2.0", id, error });
    };
    const onRequestStreamEnd = () => {
      options?.onRequestStreamEnd?.();
      fail();
    };
    // A JSON response has delivered every message it holds once `send` resolves.
    return send(message, { ...options, onRequestStreamEnd }).then(
      () => {
        if (answeredJson(id)) fail();
      },
      (error: unknown) => {
        awaiting.delete(id);
        answeredJson(id);
        throw error;
      },
    );
  };
  let closed = false;
  client.onclose = () => {
    closed = true;
    onClose();
  };
  const ready = client.connect(transport).then(
    () => {
      if (closed) throw new Error("Connection closed");
      return client;
    },
    async (error: unknown) => {
      await client.close().catch(() => undefined);
      throw error;
    },
  );
  return { client, ready };
}
