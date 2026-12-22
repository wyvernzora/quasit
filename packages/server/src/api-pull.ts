import { finished } from "node:stream/promises";

import type { HttpBindings } from "@hono/node-server";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes } from "@quasit/core";

import { fail } from "./api-failure.js";
import { globalRequest } from "./api-runs.js";
import type { Pull } from "./pull-answer.js";

/** Nothing, or a JSON object with no key, the only bodies `POST /pull` takes. Whitespace alone is neither. */
function empty(text: string) {
  if (text === "") return true;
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
  app.post("/pull", globalRequest, limited, async c => {
    if (!empty(await c.req.text())) return fail(c, codes.invalid);
    // A restart the pull asks for waits until this answer has been written, or its connection has ended.
    const pulled = await pull(finished((c.env as HttpBindings).outgoing));
    return "code" in pulled ? fail(c, pulled.code) : c.json(pulled);
  });
}
