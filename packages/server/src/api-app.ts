import { MIMEType } from "node:util";

import { Hono } from "hono";

import type { GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { checkMaxBytes, checkRoute, type CheckRoute } from "./api-check.js";
import { fail, failure } from "./api-failure.js";
import { filesRoute } from "./api-files.js";
import { pullRoute } from "./api-pull.js";
import { type RunRoutes, runRoutes } from "./api-runs.js";
import { saveRoute } from "./api-save.js";
import { sourcePath, sourceRoute } from "./api-source.js";
import type { ContractList } from "./contract-list.js";
import { pageRoute } from "./page-route.js";
import type { Pull } from "./pull-answer.js";

export interface ApiRoutes extends RunRoutes {
  /** Answers `GET /contracts`. A rejection is answered by its code, as a run's refusal is. */
  readonly contracts: () => Promise<ContractList>;
  /** Answers `POST /check`, when given. */
  readonly check?: CheckRoute;
  /** The directory of the built web page, served at `/ui/` when given. */
  readonly page?: string | undefined;
}

/** The only hostnames a `Host` header may name, so that a page whose name resolves to this machine is refused. */
const loopbackNames = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostname(host: string | undefined) {
  try {
    return host === undefined ? undefined : new URL("http://" + host).hostname;
  } catch {
    return undefined;
  }
}

function essence(type: string | undefined) {
  try {
    return type === undefined ? undefined : new MIMEType(type).essence;
  } catch {
    return undefined;
  }
}

/**
 * The API's routes behind its checks. A foreign `Host` is refused first, then every request until `ready()`, then a
 * `POST` that is not `application/json`, which no browser sends across origins without a preflight that is never
 * answered. No response is cached, and all but the page's are JSON that quotes no task, engine or library.
 */
export function apiApp(routes: ApiRoutes, ready: () => boolean, pull?: Pull, repository?: GitRepository) {
  const app = new Hono();
  app.use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!loopbackNames.has(hostname(c.req.header("host")) ?? "")) return fail(c, "forbidden");
    if (!ready()) return fail(c, codes.unavailable);
    if (c.req.method === "POST" && essence(c.req.header("content-type")) !== "application/json")
      return fail(c, "unsupported_media_type");
    await next();
  });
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
