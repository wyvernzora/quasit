import type { Context, Hono } from "hono";

import { type OverlayCatalog, overlaidCommit } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { fail, failure } from "../../api/failure.js";
import { bounded } from "../../check/queue.js";
import { taskFormats } from "../../server/drivers.js";
import { readable } from "../repository-read.js";
import { checked } from "../../request/check.js";
import { workspaceTree } from "../tree.js";

import { inHistory } from "./commit-history.js";
import type { DeployedCommit } from "./commit.js";

export interface FilesRoute {
  readonly overlaid: OverlayCatalog["overlaid"];
  /** Whether a request may carry an overlay, as `--overlays` allows. */
  readonly overlays: boolean;
  /** How long reading the workspace may take, a check's deadline unless given. */
  readonly timeoutMs?: number;
  /** On a server that runs a commit, what `GET /files?commit=` reads. */
  readonly source?: DeployedCommit | undefined;
}

/**
 * What `read` makes of the workspace, waited for within a check's deadline and while the client stays, or the code
 * of a refusal it answers instead. The catalog's read cannot be stopped, so one past the deadline runs on and is
 * dropped. A workspace the catalog refuses is answered with the catalog's message, as an overlay it refuses is, but a
 * repository that cannot be read is `unavailable`, without git's.
 */
export async function workspaceAnswer(c: Context, route: FilesRoute, read: () => Promise<object | string>) {
  const { timeoutMs = checkLimits.timeoutMs } = route;
  try {
    const answer = await bounded(Date.now() + timeoutMs, c.req.raw.signal, () => readable(read));
    return typeof answer === "string" ? fail(c, answer) : c.json(answer);
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      return c.json({ code: error.code, message: error.message }, 400);
    }
    return failure(c, error);
  }
}

/** The workspace's task files, with whether overlays are allowed. */
function filesAnswer(c: Context, route: FilesRoute) {
  const { overlaid, overlays } = route;
  const read = async () => ({ ...(await workspaceTree(overlaid)), overlays });
  return workspaceAnswer(c, route, read);
}

/**
 * The task files of `commit`, the deployed commit or an ancestor of it, read as `GET /files` reads the deployed
 * commit's and as a run's source is read at its commit, afresh and kept by nothing. No request lays an overlay over an
 * old commit, so the answer has no `overlays`. Any other name is `not_found`, without saying which kind it was.
 */
function filesAtAnswer(c: Context, route: FilesRoute, source: DeployedCommit, commit: string) {
  const read = async () => {
    const deployed = source.commit();
    if (deployed === undefined) {
      throw new QuasitError(codes.unavailable, "No commit is deployed");
    }
    if (!(await inHistory(source.repository, commit, deployed))) {
      return "not_found";
    }
    return workspaceTree((overlay, options) =>
      overlaidCommit(taskFormats, source.repository, commit, { overlay, options }),
    );
  };
  return workspaceAnswer(c, route, read);
}

/**
 * `GET /files` answers every file an overlay may replace, as the server reads them now, or with `commit` as an earlier
 * commit held them. Only a server that runs a commit reads another one.
 */
export function filesRoute(app: Hono, route: FilesRoute) {
  app.get("/files", checked("readWorkspaceFiles"), c => {
    const commit = c.req.query("commit");
    if (commit === undefined) {
      return filesAnswer(c, route);
    }
    return route.source ? filesAtAnswer(c, route, route.source, commit) : fail(c, codes.invalid);
  });
}
