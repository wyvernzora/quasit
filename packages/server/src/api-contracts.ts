import type { Hono } from "hono";

import type { ContractList } from "./contract-list.js";
import { checked } from "./request-check.js";

/**
 * `GET /contracts` answers everything a run started now could call. A rejection is answered by its code, as a run's
 * refusal is. Returns its path and methods.
 */
export function contractsRoute(app: Hono, contracts: () => Promise<ContractList>): [string, string] {
  app.get("/contracts", checked("listContracts"), async c => c.json(await contracts()));
  return ["/contracts", "GET, HEAD"];
}
