import type { JsonObject } from "@quasit/core";
import { baseUrl, credential, fields, requestSender, type ConnectionDriver } from "@quasit/connections";

import { requestTool } from "./request/tool.js";

/**
 * An HTTP connection publishes one `<name>/request` tool bound to its base URL. It holds the network connections its
 * requests were sent on, and closes once each request has ended.
 */
export const httpConnection: ConnectionDriver = (name: string, entry: JsonObject, secrets, path) => {
  const data = fields(entry, path, ["driver", "baseUrl", "auth"]);
  const base = baseUrl(data.baseUrl, path + "/baseUrl");
  const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
  const sender = requestSender();
  const tool = requestTool(name, base, auth, sender);
  return { source: { name, list: () => Promise.resolve([tool]) }, close: sender.close };
};
