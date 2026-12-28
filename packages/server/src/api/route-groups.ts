import type { Hono } from "hono";

import { checkMaxBytes, checkRoute } from "../check/route.js";
import { commitRoute } from "../workspace/routes/commit.js";
import { contractsRoute } from "../contracts/route.js";
import { draftPaths, draftRoute } from "../drafts/route.js";
import { filesRoute } from "../workspace/routes/files.js";
import { historyRoute } from "../workspace/routes/history.js";
import { publishRoute } from "../publish/route.js";
import { pullRoute } from "../pull/route.js";
import { runPaths, runRoutes } from "../runs/route.js";
import { saveRoute } from "../save/route.js";
import { secretPaths, secretsRoute } from "../secrets/route.js";
import { settingsPaths, settingsRoute } from "../settings/route.js";
import { sourcePath, sourceRoute } from "../runs/source.js";
import { tasksRoute } from "../workspace/routes/tasks.js";
import type { Pull } from "../pull/answer.js";

import type { ApiRoutes, CommitSource } from "./app.js";
import { documentRoute } from "./document-route.js";
import { serverRoute } from "./server-route.js";

/** The paths a group of routes serves, with the methods each allows. */
export type RoutePaths = [string, string][];

export interface ApiSetup {
  readonly app: Hono;
  readonly routes: ApiRoutes;
  readonly overlays: boolean;
  readonly loadTimeoutMs: number | undefined;
  readonly source: CommitSource | undefined;
}

export function readRoutes({ app, routes, overlays, loadTimeoutMs, source }: ApiSetup): RoutePaths {
  // A run's body can then carry an overlay, so it is read up to the ceiling a check's is, or the server's if higher.
  const ceiling = () => Math.max(routes.maxBytes(), checkMaxBytes);
  const overlayLimits = { overlays, maxBytes: ceiling, ...(loadTimeoutMs !== undefined && { loadTimeoutMs }) };
  runRoutes(app, overlays ? { ...routes, ...overlayLimits } : routes);
  commitRoute(app, source, loadTimeoutMs);
  const paths: RoutePaths = [...runPaths, contractsRoute(app, routes.contracts), ["/commit", "GET, HEAD"]];
  paths.push(serverRoute(app), documentRoute(app));
  return paths;
}

export function checkRoutes({ app, routes }: ApiSetup): RoutePaths {
  if (!routes.check) {
    return [];
  }
  checkRoute(app, routes.check, routes.log, routes.track);
  return [["/check", "POST"]];
}

export function workspaceRoutes({ app, routes, overlays, loadTimeoutMs, source }: ApiSetup): RoutePaths {
  const { overlaid } = routes.tasks;
  if (!(routes.check && overlaid)) {
    return [];
  }
  const { save } = routes.check;
  const timeout = loadTimeoutMs !== undefined && { timeoutMs: loadTimeoutMs };
  const saved = routes.settings?.reread && { saved: routes.settings.reread };
  const files = { overlaid, overlays, ...timeout, ...(save !== undefined && { save }), ...saved, source };
  filesRoute(app, files);
  tasksRoute(app, files);
  saveRoute(app, files);
  const paths: RoutePaths = [
    ["/files", "GET, HEAD, POST"],
    ["/tasks", "GET, HEAD, POST"],
  ];
  if (source) {
    paths.push(historyRoute(app, files, source));
  }
  return paths;
}

export function settingsRoutes({ app, routes }: ApiSetup): RoutePaths {
  if (!routes.settings) {
    return [];
  }
  settingsRoute(app, routes.settings, routes.log, routes.track);
  secretsRoute(app, routes.settings, routes.log, routes.track);
  return [...settingsPaths, ...secretPaths];
}

export function pullRoutes({ app }: ApiSetup, pull: Pull | undefined): RoutePaths {
  if (!pull) {
    return [];
  }
  pullRoute(app, pull);
  return [["/pull", "POST"]];
}

export function sourceRoutes({ app, routes, source }: ApiSetup): RoutePaths {
  if (!source) {
    return [];
  }
  sourceRoute(app, routes.reader, source.repository);
  const paths: RoutePaths = [[sourcePath, "GET, HEAD"]];
  draftRoute(app, source.drafts, routes.log, routes.track);
  publishRoute(app, source.publish, routes.log, routes.track);
  paths.push(...draftPaths);
  return paths;
}
