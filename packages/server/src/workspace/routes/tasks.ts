import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { OverlayBody } from "@quasit/api";
import { parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { checkMaxBytes } from "../../check/route.js";
import { fail } from "../../api/failure.js";
import { globalRequest } from "../../runs/route.js";
import { taskFormats } from "../../server/drivers.js";
import { catalogOverlay, overlaysAllowed } from "../../request/overlay.js";
import { checked } from "../../request/check.js";
import { jsonBody } from "../../runs/request.js";
import { workspaceTasks } from "../tasks.js";

import { type FilesRoute, workspaceAnswer } from "./files.js";

/**
 * `GET /tasks` answers the tasks the workspace holds, with what each binds, and the directories whose task does not
 * load, read as `GET /files` reads its files, and `POST /tasks` the same for the workspace as the overlay of its body
 * changes it, which `POST /check` takes in the same shape. Nothing else sees that overlay.
 */
export function tasksRoute(app: Hono, route: FilesRoute) {
  const { overlaid } = route;
  app.get("/tasks", checked("listTasks"), c =>
    workspaceAnswer(c, route, () => workspaceTasks(overlaid, parseOverlay({}, taskFormats))),
  );
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  const allowed = overlaysAllowed(route.overlays);
  app.post("/tasks", globalRequest, limited, allowed, checked("listOverlaidTasks"), async c => {
    const body = (await jsonBody(c)) as OverlayBody;
    const requested = catalogOverlay(c, body.overlay);
    if (!("overlay" in requested)) {
      return requested;
    }
    return workspaceAnswer(c, route, () => workspaceTasks(overlaid, requested.overlay));
  });
}
