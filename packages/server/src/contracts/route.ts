import type { Hono } from "hono";

import { checked } from "../request/check.js";

import type { ContractList } from "./list.js";

/**
 * `GET /contracts` answers everything a run started now could call. A rejection is answered by its code, as a run's
 * refusal is. Returns its path and methods.
 */
export function contractsRoute(app: Hono, contracts: () => Promise<ContractList>): [string, string] {
  app.get("/contracts", checked("listContracts"), async c => c.json(await contracts()));
  return ["/contracts", "GET, HEAD"];
}
