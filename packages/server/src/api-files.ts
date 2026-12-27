import type { Context, Hono } from "hono";

import { type OverlayCatalog, overlaidCommit } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import type { DeployedCommit } from "./api-commit.js";
import { fail, failure } from "./api-failure.js";
import { bounded } from "./check-queue.js";
import { inHistory } from "./commit-history.js";
import { taskFormats } from "./drivers.js";
import { readable } from "./repository-read.js";
import { parameters } from "./run-filter.js";
import { workspaceTasks } from "./workspace-tasks.js";
import { workspaceTree } from "./workspace-tree.js";

export interface FilesRoute {
  readonly overlaid: OverlayCatalog["overlaid"];
  /** Whether a request may carry an overlay, as `--overlays` allows. */
  readonly overlays: boolean;
  /** How long reading the workspace may take, a check's deadline unless given. */
  readonly timeoutMs?: number;
  /** The working tree that `POST /files` writes into, as `--save` allows. Without it, a save is refused. */
  readonly save?: string;
  /** Work out the settings again over the tasks a save has written, which never rejects. */
  readonly saved?: () => Promise<void>;
  /** On a server that runs a commit, what `GET /files?commit=` reads. */
  readonly source?: DeployedCommit | undefined;
}

/**
 * What `read` makes of the workspace, waited for within a check's deadline and while the client stays, or the code
 * of a refusal it answers instead. The catalog's read cannot be stopped, so one past the deadline runs on and is
 * dropped. A workspace the catalog refuses is answered with the catalog's message, as an overlay it refuses is, but a
 * repository that cannot be read is `unavailable`, without git's. With `saved` the files are read back after a save has
 * written, so any failure is the server's own.
 */
export async function workspaceAnswer(
  c: Context,
  route: FilesRoute,
  read: () => Promise<object | string>,
  saved = false,
) {
  const { timeoutMs = checkLimits.timeoutMs } = route;
  try {
    const answer = await bounded(Date.now() + timeoutMs, c.req.raw.signal, () => readable(read));
    return typeof answer === "string" ? fail(c, answer) : c.json(answer);
  } catch (error) {
    // After a save has written, a failure to read the files back must not read as a refusal that wrote nothing.
    if (saved) return fail(c, codes.internal);
    if (error instanceof QuasitError && error.code === codes.invalid)
      return c.json({ code: error.code, message: error.message }, 400);
    return failure(c, error);
  }
}

/** The workspace's task files, with whether overlays and saves are allowed. */
export function filesAnswer(c: Context, route: FilesRoute, saved = false) {
  const { overlaid, overlays } = route;
  const read = async () => ({ ...(await workspaceTree(overlaid)), overlays, save: route.save !== undefined });
  return workspaceAnswer(c, route, read, saved);
}

/**
 * The task files of `commit`, the deployed commit or an ancestor of it, read as `GET /files` reads the deployed
 * commit's and as a run's source is read at its commit, afresh and kept by nothing. Nothing can be saved to an old
 * commit, so the answer has no flags. Any other name is `not_found`, without saying which kind it was.
 */
function filesAtAnswer(c: Context, route: FilesRoute, source: DeployedCommit, commit: string) {
  const read = async () => {
    const deployed = source.commit();
    if (deployed === undefined) throw new QuasitError(codes.unavailable, "No commit is deployed");
    if (!(await inHistory(source.repository, commit, deployed))) return "not_found";
    return workspaceTree((overlay, options) =>
      overlaidCommit(taskFormats, source.repository, commit, overlay, options),
    );
  };
  return workspaceAnswer(c, route, read);
}

/**
 * `GET /files` answers every file an overlay may replace, as the server reads them now, or with `commit` as an earlier
 * commit held them, and `GET /tasks` the tasks that read holds, with what each binds. Only a server that runs a commit
 * reads another one.
 */
export function filesRoute(app: Hono, route: FilesRoute) {
  app.get("/files", c => {
    const given = parameters(name => c.req.queries(name), ["commit"]);
    if (!given) return fail(c, codes.invalid);
    const [commit] = given;
    if (commit === undefined) return filesAnswer(c, route);
    return route.source ? filesAtAnswer(c, route, route.source, commit) : fail(c, codes.invalid);
  });
  app.get("/tasks", c => workspaceAnswer(c, route, () => workspaceTasks(route.overlaid)));
}
