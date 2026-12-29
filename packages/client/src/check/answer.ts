import * as api from "@quasit/api";

import { serverSender } from "../server/request.js";

/**
 * Ask the server at `server` to check its workspace, under `overlay` when given, waiting `timeoutMs` at most for the
 * whole answer: a check may wait in line and then work for a minute.
 */
export const checkWorkspace = (server: string, timeoutMs = 120_000, overlay?: api.Overlay) =>
  api.checkWorkspace(overlay ? { overlay } : {}, { via: serverSender(server, { timeoutMs }) });
