import * as api from "@quasit/api";

import { serverSender } from "../server/request.js";

/** Ask the server at `server` for everything its workspace can call, waiting `timeoutMs` at most for the whole answer. */
export const listContracts = (server: string, timeoutMs = 30_000) =>
  api.listContracts({ via: serverSender(server, { timeoutMs }) });
