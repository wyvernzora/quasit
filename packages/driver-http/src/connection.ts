import {
  baseUrl,
  credential,
  fields,
  requestSender,
  type ConnectionDriver,
  type HandOff,
  type OutgoingRequest,
} from "@quasit/connections";

import { requestTool } from "./request/tool.js";

/**
 * An HTTP connection publishes one `<name>/request` tool bound to its base URL. It holds the network connections its
 * requests were sent on, and closes once each request has ended.
 */
export const httpConnection = httpConnectionWith();

/** The same driver for a host that is handed each request, by its HTTP method, right before it is sent. */
export function httpConnectionWith(handOff?: HandOff): ConnectionDriver {
  return (name, entry, secrets, path) => {
    const data = fields(entry, path, ["driver", "baseUrl", "auth"]);
    const base = baseUrl(data.baseUrl, path + "/baseUrl");
    const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
    const sender = requestSender();
    const send = (url: URL, request: OutgoingRequest) =>
      sender.send(
        url,
        request,
        handOff &&
          (() => {
            handOff({ connection: name, method: request.method });
          }),
      );
    const tool = requestTool(name, base, auth, send);
    return { source: { name, list: () => Promise.resolve([tool]) }, close: sender.close };
  };
}
