import type { ConnectionDriver } from "./connection.js";
import { fields } from "./fields.js";
import { baseUrl, credential } from "./http-connection.js";
import { mcpSession } from "./mcp-session.js";
import { listMcpTools } from "./mcp-tools.js";

// The transport sets these, so the credential cannot replace one.
const reserved = new Set([
  "accept",
  "last-event-id",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "mcp-session-id",
]);

/** An MCP connection publishes each tool its server lists. Loading it contacts nothing. */
export const mcpConnection: ConnectionDriver = (name, entry, env, path) => {
  const data = fields(entry, path, ["driver", "url", "auth"]);
  const url = baseUrl(data.url, path + "/url");
  const auth = data.auth === undefined ? undefined : credential(data.auth, env, name, path + "/auth");
  if (auth && reserved.has(auth.header.toLowerCase()))
    throw new Error("Invalid header name at " + path + "/auth/header");
  const session = mcpSession(url, auth);
  return {
    source: { name, list: signal => listMcpTools(name, session, auth, signal) },
    close: session.close,
  };
};
