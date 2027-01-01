import type { Hono } from "hono";

import type { TaskChange, TaskChangePage } from "@quasit/api/internal";

import { type TaskChangeRow, taskChanges } from "../../store/saved/operations/activations.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse } from "./answer.js";
import { failures } from "./failures.js";
import { pathOf, queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const pageSize = 50;

const pathParameters = pathOf("listTaskChanges");
const queryParameters = queryOf("listTaskChanges");

const wireChange = ({ versionId, name, ...change }: TaskChangeRow): TaskChange => ({
  ...change,
  version: versionId === null || name === null ? null : { versionId, name },
});

export function taskChangeRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/tasks/:taskId/history";
  app.get(path, allowed(services, services.mayRead), async c => {
    const { taskId } = pathParameters(c) as { readonly taskId: string };
    const { after } = queryParameters(c) as { readonly after?: string };
    const found = await taskChanges(services.saving.reads, taskId, { after, limit: pageSize + 1 });
    if (!found) {
      return refuse(c, failures.unknown);
    }
    const page = found.slice(0, pageSize);
    const next = found.length > page.length && page.at(-1)?.activationId;
    return answer(c, { changes: page.map(wireChange), ...(next && { next }) } satisfies TaskChangePage);
  });
  return [path, "GET, HEAD"];
}
