import {
  baseUrl,
  credential,
  fields,
  guarding,
  requestSender,
  type Check,
  type ConnectionDriver,
  type HandOff,
  type Outcome,
  type OutgoingRequest,
} from "@quasit/connections";

import { requestTool } from "./request/tool.js";

/**
 * An HTTP connection publishes one `<name>/request` tool bound to its base URL. It holds the network connections its
 * requests were sent on, and closes once each request has ended.
 */
export const httpConnection = httpConnectionWith();

/**
 * The same driver for a host that guards each request. Once its connection is ready the request waits for `check`, and
 * right before it is sent it is handed to `handOff`. Both are told its HTTP method. `outcome` is told what becomes of it.
 */
export function httpConnectionWith(handOff?: HandOff, check?: Check, outcome?: Outcome): ConnectionDriver {
  return (name, entry, secrets, path) => {
    const data = fields(entry, path, ["driver", "baseUrl", "auth"]);
    const base = baseUrl(data.baseUrl, path + "/baseUrl");
    const auth = data.auth === undefined ? undefined : credential(data.auth, secrets, name, path + "/auth");
    const guardRequest = guarding(name, { handOff, check, outcome });
    const sender = requestSender();
    const send = async (url: URL, request: OutgoingRequest) => {
      const guard = guardRequest?.(request.method);
      const outgoing = { ...request, onEnd: guard?.ended };
      const response = await sender.send(url, outgoing, guard?.handOff, guard?.check);
      return { response, answered: () => guard?.answered?.() };
    };
    const tool = requestTool(name, base, auth, send);
    return { source: { name, list: () => Promise.resolve([tool]) }, close: sender.close };
  };
}
