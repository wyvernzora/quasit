import { Hono } from "hono";

import type { CheckRoute } from "../check/route.js";
import type { DeployedCommit } from "../workspace/routes/commit.js";
import type { RunRoutes } from "../runs/route.js";
import type { SettingsRoute } from "../settings/route.js";
import type { ContractList } from "../contracts/list.js";
import type { DraftKeeper } from "../drafts/keeper.js";
import type { Pull } from "../pull/answer.js";
import type { Publish } from "../publish/gate.js";

import { pageRoute } from "./page-route.js";
import { apiGuard } from "./guard.js";
import { fail, failure } from "./failure.js";
import {
  checkRoutes,
  pullRoutes,
  readRoutes,
  type RoutePaths,
  settingsRoutes,
  sourceRoutes,
  workspaceRoutes,
} from "./route-groups.js";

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
 * `--publish` where it keeps its draft and what publishes it.
 */
export interface CommitSource extends DeployedCommit {
  readonly drafts?: DraftKeeper | undefined;
  readonly publish?: Publish | undefined;
}

/**
 * The API's routes behind the checks of `apiGuard`. Every response but the page's is JSON that quotes no task, engine
 * or library.
 */
export function apiApp(routes: ApiRoutes, ready: () => boolean, pull?: Pull, source?: CommitSource) {
  const app = new Hono();
  app.use(apiGuard(ready));
  const overlays = routes.check?.overlays === true;
  const loadTimeoutMs = routes.check?.timeoutMs;
  const setup = { app, routes, overlays, loadTimeoutMs, source };
  const paths = [
    ...readRoutes(setup),
    ...checkRoutes(setup),
    ...workspaceRoutes(setup),
    ...settingsRoutes(setup),
    ...pullRoutes(setup, pull),
    ...sourceRoutes(setup),
  ];
  pageRoute(app, routes.page);
  refuseOtherMethods(app, paths);
  app.notFound(c => fail(c, "not_found"));
  app.onError((error, c) => failure(c, error));
  return app;
}

function refuseOtherMethods(app: Hono, paths: RoutePaths) {
  for (const [path, allow] of paths) {
    app.all(path, c => {
      c.header("Allow", allow);
      return fail(c, "method_not_allowed");
    });
  }
}
