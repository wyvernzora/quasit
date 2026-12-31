import { baseUrl, credential, fields, type ConnectionDriver, type HandOff } from "@quasit/connections";

import { mcpSession } from "./client/session.js";
import { listMcpTools } from "./tools/list.js";

// The transport sets these, so the credential cannot replace one.
const transportHeaders = new Set([
  "accept",
  "last-event-id",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "mcp-session-id",
]);

/** An MCP connection publishes each tool its server lists. Loading it contacts nothing. */
export const mcpConnection = mcpConnectionWith();

/**
 * The same driver for a host that is handed each message, by its JSON-RPC method, right before it is sent. The
 * messages of a handshake and a cancellation are among them.
 */
export function mcpConnectionWith(handOff?: HandOff): ConnectionDriver {
  return (name, entry, secrets, path) => {
    const data = fields(entry, path, ["driver", "url", "auth"]);
    const url = baseUrl(data.url, path + "/url");
    const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
    if (auth && transportHeaders.has(auth.header.toLowerCase())) {
      throw new Error("Invalid header name at " + path + "/auth/header");
    }
    const session = mcpSession(
      url,
      auth,
      handOff &&
        (method => {
          handOff({ connection: name, method });
        }),
    );
    return {
      source: { name, list: signal => listMcpTools(name, session, auth, signal) },
      close: session.close,
    };
  };
}
