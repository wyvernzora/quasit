import { Hono } from "hono";

import { checkMaxBytes, checkRoute, type CheckRoute } from "../check/route.js";
import { commitRoute, type DeployedCommit } from "../workspace/routes/commit.js";
import { contractsRoute } from "../contracts/route.js";
import { draftPaths, draftsRoute } from "../drafts/route.js";
import { filesRoute } from "../workspace/routes/files.js";
import { historyRoute } from "../workspace/routes/history.js";
import { publishRoute } from "../publish/route.js";
import { pullRoute } from "../pull/route.js";
import { runPaths, type RunRoutes, runRoutes } from "../runs/route.js";
import { saveRoute } from "../save/route.js";
import { secretPaths, secretsRoute } from "../secrets/route.js";
import { type SettingsRoute, settingsPaths, settingsRoute } from "../settings/route.js";
import { sourcePath, sourceRoute } from "../runs/source.js";
import { tasksRoute } from "../workspace/routes/tasks.js";
import type { ContractList } from "../contracts/list.js";
import type { DraftsKeeper } from "../drafts/keeper.js";
import type { Pull } from "../pull/answer.js";
import type { Publish } from "../publish/gate.js";

import { pageRoute } from "./page-route.js";
import { serverRoute } from "./server-route.js";
import { apiGuard } from "./guard.js";
import { documentRoute } from "./document-route.js";
import { fail, failure } from "./failure.js";

export interface ApiRoutes extends RunRoutes {
  /** Answers `GET /contracts`. A rejection is answered by its code, as a run's refusal is. */
  readonly contracts: () => Promise<ContractList>;
  /** Answers `POST /check`, when given. */
  readonly check?: CheckRoute;
  /** The directory of the built web page, served at `/ui/` when given. */
  readonly page?: string | undefined;
  /** Answers `GET` and `PUT /settings`, `/workflows/state`, `/workflows/<id>/run` and `/secrets`, when given. */
  readonly settings?: SettingsRoute;
}

/**
 * What a server that runs a commit reads: its repository, the commit it runs now, which a pull moves, and with
 * `--publish` where it keeps its drafts and what publishes one.
 */
export interface CommitSource extends DeployedCommit {
  readonly drafts?: DraftsKeeper | undefined;
  readonly publish?: Publish | undefined;
}

/**
 * The API's routes behind the checks of `apiGuard`. Every response but the page's is JSON that quotes no task, engine
 * or library.
 */
export function apiApp(routes: ApiRoutes, ready: () => boolean, pull?: Pull, source?: CommitSource) {
  const app = new Hono();
  app.use(apiGuard(ready));
  // A run's body can then carry an overlay, so it is read up to the ceiling a check's is, or the server's if higher.
  const overlays = routes.check?.overlays === true;
  const loadTimeoutMs = routes.check?.timeoutMs;
  const ceiling = () => Math.max(routes.maxBytes(), checkMaxBytes);
  const own = { overlays, maxBytes: ceiling, ...(loadTimeoutMs !== undefined && { loadTimeoutMs }) };
  runRoutes(app, overlays ? { ...routes, ...own } : routes);
  commitRoute(app, source, loadTimeoutMs);
  const paths: [string, string][] = [...runPaths, contractsRoute(app, routes.contracts), ["/commit", "GET, HEAD"]];
  paths.push(serverRoute(app), documentRoute(app));
  if (routes.check) {
    checkRoute(app, routes.check, routes.log, routes.track);
    paths.push(["/check", "POST"]);
  }
  const { overlaid } = routes.tasks;
  if (routes.check && overlaid) {
    const { save } = routes.check;
    const timeout = loadTimeoutMs !== undefined && { timeoutMs: loadTimeoutMs };
    const saved = routes.settings?.reread && { saved: routes.settings.reread };
    const files = { overlaid, overlays, ...timeout, ...(save !== undefined && { save }), ...saved, source };
    filesRoute(app, files);
    tasksRoute(app, files);
    saveRoute(app, files);
    paths.push(["/files", "GET, HEAD, POST"], ["/tasks", "GET, HEAD, POST"]);
    if (source) paths.push(historyRoute(app, files, source));
  }
  if (routes.settings) {
    settingsRoute(app, routes.settings, routes.log, routes.track);
    secretsRoute(app, routes.settings, routes.log, routes.track);
    paths.push(...settingsPaths, ...secretPaths);
  }
  if (pull) {
    pullRoute(app, pull);
    paths.push(["/pull", "POST"]);
  }
  if (source) {
    sourceRoute(app, routes.reader, source.repository);
    paths.push([sourcePath, "GET, HEAD"]);
    draftsRoute(app, source.drafts, source.commit, routes.log, routes.track);
    publishRoute(app, source.publish, routes.log, routes.track);
    paths.push(...draftPaths);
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
