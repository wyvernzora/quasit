import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail } from "../api/failure.js";
import { checked } from "../request/check.js";
import { globalRequest } from "../runs/route.js";

import type { Pull } from "./answer.js";

/** Nothing, or a JSON object with no key, the only bodies `POST /pull` takes. Whitespace alone is neither. */
export function empty(text: string) {
  if (text === "") {
    return true;
  }
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null && !Array.isArray(body) && Object.keys(body).length === 0;
  } catch {
    return false;
  }
}

/** `POST /pull` runs the pull gate and answers what it did, or the code it refused with and never a message. */
export function pullRoute(app: Hono, pull: Pull) {
  const limited = bodyLimit({ maxSize: 1024, onError: c => fail(c, codes.limit) });
  app.post("/pull", globalRequest, limited, checked("pullWorkspace"), async c => {
    if (!empty(await c.req.text())) {
      return fail(c, codes.invalid);
    }
    const pulled = await pull();
    return "code" in pulled ? fail(c, pulled.code) : c.json(pulled);
  });
}
