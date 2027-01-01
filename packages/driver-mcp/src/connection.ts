import {
  baseUrl,
  credential,
  fields,
  guarding,
  type Check,
  type ConnectionDriver,
  type HandOff,
  type Outcome,
} from "@quasit/connections";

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
 * The same driver for a host that guards each message, those of a handshake included. Once its connection is ready the
 * message waits for `check`, and right before it is sent it is handed to `handOff`. Both are told its JSON-RPC method. `outcome`
 * is told what becomes of it.
 */
export function mcpConnectionWith(handOff?: HandOff, check?: Check, outcome?: Outcome): ConnectionDriver {
  return (name, entry, secrets, path) => {
    const data = fields(entry, path, ["driver", "url", "auth"]);
    const url = baseUrl(data.url, path + "/url");
    const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
    if (auth && transportHeaders.has(auth.header.toLowerCase())) {
      throw new Error("Invalid header name at " + path + "/auth/header");
    }
    const session = mcpSession(url, auth, guarding(name, { handOff, check, outcome }));
    return {
      source: { name, list: signal => listMcpTools(name, session, auth, signal) },
      close: session.close,
    };
  };
}
