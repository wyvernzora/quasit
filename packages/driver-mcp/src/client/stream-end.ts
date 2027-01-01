import type { ProtocolError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { cancelledMethod } from "../http/cancellation.js";

/** The JSON-RPC error code of a request whose response ended without its result. The SDK uses no such code. */
const streamEndedCode = -32099;

/** The data of that error, which no server can send, since the SDK keeps an error's data by reference. */
const streamEndedData = {};

/** Whether the link itself failed a request because its response ended without its result. */
export const endedWithoutResult = (error: ProtocolError) => error.data === streamEndedData;

export function endStreamsOnResponse(
  transport: StreamableHTTPClientTransport,
  awaiting: Set<unknown>,
  settle: (id: unknown) => void,
) {
  // The client chains this handler before its own, so a response ends its stream as it is delivered.
  transport.onmessage = message => {
    if ("method" in message || !("id" in message)) {
      return;
    }
    awaiting.delete(message.id);
    settle(message.id);
  };
}

interface Network {
  readonly answeredJson: (id: unknown) => boolean;
  readonly cancel: (id: unknown) => void;
}

/** Fail a request whose stream ends without its result, and end one in the turn in which the SDK cancels it. */
export function endRequests(
  transport: StreamableHTTPClientTransport,
  awaiting: Set<unknown>,
  { answeredJson, cancel }: Network,
) {
  const send = transport.send.bind(transport);
  // The transport reports a request's stream ending, but the client does not ask, so that request would wait.
  transport.send = (message, options) => {
    if (!Array.isArray(message) && "method" in message && message.method === cancelledMethod) {
      // Its cancellation takes several turns to come to the network, and until then the request could still be written.
      cancel(message.params?.requestId);
    }
    if (Array.isArray(message) || !("method" in message && "id" in message)) {
      return send(message, options);
    }
    const { id } = message;
    awaiting.add(id);
    const fail = () => {
      if (!awaiting.delete(id)) {
        return;
      }
      const error = { code: streamEndedCode, message: "Response ended without a result", data: streamEndedData };
      transport.onmessage?.({ jsonrpc: "2.0", id, error });
    };
    const onRequestStreamEnd = () => {
      options?.onRequestStreamEnd?.();
      fail();
    };
    // A JSON response has delivered every message it holds once `send` resolves.
    return send(message, { ...options, onRequestStreamEnd }).then(
      () => {
        if (answeredJson(id)) {
          fail();
        }
      },
      (error: unknown) => {
        awaiting.delete(id);
        answeredJson(id);
        throw error;
      },
    );
  };
}
