import type { Hono } from "hono";

import { apiDocument } from "@quasit/api";

import { checked } from "../request/check.js";

/**
 * `GET /openapi.json` answers the API document, the reference for the operations it describes, so a client or a tool
 * reads the API from the server it calls. Returns its path and methods.
 */
export function documentRoute(app: Hono): [string, string] {
  app.get("/openapi.json", checked("readApiDocument"), c => c.json(apiDocument));
  return ["/openapi.json", "GET, HEAD"];
}
