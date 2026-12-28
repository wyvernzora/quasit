import type { JsonObject } from "@quasit/core";
import { baseUrl, credential, fields, type ConnectionDriver } from "@quasit/connections";

import { requestTool } from "./request/tool.js";

/** An HTTP connection publishes one `<name>/request` tool bound to its base URL. It holds no resources. */
export const httpConnection: ConnectionDriver = (name: string, entry: JsonObject, secrets, path) => {
  const data = fields(entry, path, ["driver", "baseUrl", "auth"]);
  const base = baseUrl(data.baseUrl, path + "/baseUrl");
  const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
  const tool = requestTool(name, base, auth);
  return { source: { name, list: () => Promise.resolve([tool]) }, close: () => Promise.resolve() };
};
