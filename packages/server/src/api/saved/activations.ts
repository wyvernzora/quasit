import type { Hono } from "hono";

import type { Activation } from "@quasit/api/internal";

import { type ActivationRow, earlierActivations } from "../../store/saved/operations/activations.js";

import { allowed, answer, refuse } from "./answer.js";
import { failures } from "./failures.js";
import { queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const pageSize = 50;

const queryParameters = queryOf("listActivations");

const wireActivation = ({ message, ...row }: ActivationRow): Activation => ({
  ...row,
  ...(message !== null && { message }),
});

export function activationRoutes(app: Hono, services: SavedServices): [string, string] {
  const path = "/v2/activations";
  app.get(path, allowed(services, services.mayRead), async c => {
    const { after } = queryParameters(c) as { readonly after?: string };
    const found = await earlierActivations(services.saving.reads, after, pageSize + 1);
    if (!found) {
      return refuse(c, failures.unknown);
    }
    const page = found.slice(0, pageSize);
    const next = found.length > page.length && page.at(-1)?.activationId;
    return answer(c, { activations: page.map(wireActivation), ...(next && { next }) });
  });
  return [path, "GET, HEAD"];
}
