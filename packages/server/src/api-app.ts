import { Hono } from "hono";

import type { GitRepository } from "@quasit/catalog";

import { checkMaxBytes, checkRoute, type CheckRoute } from "./api-check.js";
import { fail, failure } from "./api-failure.js";
import { filesRoute } from "./api-files.js";
import { apiGuard } from "./api-guard.js";
import { pullRoute } from "./api-pull.js";
import { type RunRoutes, runRoutes } from "./api-runs.js";
import { saveRoute } from "./api-save.js";
import { settingsRoute } from "./api-settings.js";
import { sourcePath, sourceRoute } from "./api-source.js";
import type { ContractList } from "./contract-list.js";
import { pageRoute } from "./page-route.js";
import type { Pull } from "./pull-answer.js";
import type { SettingsKeeper } from "./settings-keeper.js";

export interface ApiRoutes extends RunRoutes {
  /** Answers `GET /contracts`. A rejection is answered by its code, as a run's refusal is. */
  readonly contracts: () => Promise<ContractList>;
  /** Answers `POST /check`, when given. */
  readonly check?: CheckRoute;
  /** The directory of the built web page, served at `/ui/` when given. */
  readonly page?: string | undefined;
  /** Answers `GET` and `PUT /settings`, when given. */
  readonly settings?: SettingsKeeper;
}

/**
 * The API's routes behind the checks of `apiGuard`. Every response but the page's is JSON that quotes no task, engine
 * or library.
 */
export function apiApp(routes: ApiRoutes, ready: () => boolean, pull?: Pull, repository?: GitRepository) {
  const app = new Hono();
  app.use(apiGuard(ready));
  // A run's body can then carry an overlay, so it is read up to the ceiling a check's is, or the server's if higher.
  const overlays = routes.check?.overlays === true;
  const loadTimeoutMs = routes.check?.timeoutMs;
  const ceiling = Math.max(routes.maxBytes, checkMaxBytes);
  const own = { overlays, maxBytes: ceiling, ...(loadTimeoutMs !== undefined && { loadTimeoutMs }) };
  runRoutes(app, overlays ? { ...routes, ...own } : routes);
  app.get("/contracts", async c => c.json(await routes.contracts()));
  // A client learns what the server runs without paying for a live listing. Only a server that runs a commit names one,
  // and its catalog holds that commit loaded, so the snapshot costs nothing.
  app.get("/commit", async c => c.json(repository ? { commit: (await routes.tasks.snapshot()).commit } : {}));
  const paths: [string, string][] = [
    ["/runs", "GET, HEAD, POST"],
    ["/runs/:runId", "GET, HEAD"],
    ["/contracts", "GET, HEAD"],
    ["/commit", "GET, HEAD"],
  ];
  if (routes.check) {
    checkRoute(app, routes.check, routes.log, routes.track);
    paths.push(["/check", "POST"]);
  }
  const { overlaid } = routes.tasks;
  if (routes.check && overlaid) {
    const { save } = routes.check;
    const timeout = loadTimeoutMs !== undefined && { timeoutMs: loadTimeoutMs };
    const files = { overlaid, overlays, ...timeout, ...(save !== undefined && { save }) };
    filesRoute(app, files);
    saveRoute(app, files);
    paths.push(["/files", "GET, HEAD, POST"]);
  }
  if (routes.settings) {
    settingsRoute(app, routes.settings, routes.log, routes.track);
    paths.push(["/settings", "GET, HEAD, PUT"]);
  }
  if (pull) {
    pullRoute(app, pull);
    paths.push(["/pull", "POST"]);
  }
  if (repository) {
    sourceRoute(app, routes.reader, repository);
    paths.push([sourcePath, "GET, HEAD"]);
  }
  pageRoute(app, routes.page);
  for (const [path, allow] of paths)
    app.all(path, c => {
      c.header("Allow", allow);
      return fail(c, "method_not_allowed");
    });
  app.notFound(c => fail(c, "not_found"));
  app.onError((error, c) => failure(c, error));
  return app;
}
