import type { Hono } from "hono";

import { type GitRepository, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { checked } from "../../request/check.js";
import { taskFormats } from "../../server/drivers.js";
import { listedTasks } from "../tasks.js";

import type { DeployedCommit } from "./commit.js";
import { type FilesRoute, workspaceAnswer } from "./files.js";
import { inHistory } from "./commit-history.js";

/** The most commits one page lists. */
const pageSize = 50;

/**
 * One page of the commits from `from` along first parents that changed `path`, newest first, after `cursor`, the last
 * commit of the page before, when given. One more is asked for than the page holds, to learn whether there are more,
 * and one more again with a cursor, since the cursor itself comes first when it changed the path.
 */
async function page(repository: GitRepository, from: string, path: string, cursor?: string) {
  const asked = pageSize + (cursor === undefined ? 1 : 2);
  const listed = (await repository.commits(cursor ?? from, asked, path)).filter(({ commit }) => commit !== cursor);
  const commits = listed.slice(0, pageSize);
  const last = commits.at(-1);
  return { commits, ...(listed.length > pageSize && last && { cursor: last.commit }) };
}

/**
 * `GET /history?task=<name>` answers the commits reachable from the deployed commit that changed the task's directory
 * at that commit, as `GET /tasks` names it, a page at a time. A task with no directory there, as a mounted task has
 * none in this repository, is `not_found` as an unknown one is. The tasks are read as `GET /files` reads its files, so a
 * commit whose files do not load is refused as it refuses it. A cursor that is neither the deployed commit nor an
 * ancestor of it is `invalid`. Only cursors on the first-parent chain are handed out, but any other ancestor, such as
 * a commit of a merged side branch, continues from that commit along its own first parents. Nothing is kept.
 */
export function historyRoute(app: Hono, route: FilesRoute, source: DeployedCommit) {
  app.get("/history", checked("readTaskHistory"), c => {
    // `checked` has held `task`, which the document requires, and `cursor` to one value each, never empty.
    const { task, cursor } = c.req.query();
    const read = async () => {
      const loaded = await route.overlaid(parseOverlay({}, taskFormats));
      const { commit } = loaded;
      const path = listedTasks(loaded).find(({ name }) => name === task)?.path;
      if (commit === undefined) {
        return codes.unavailable;
      }
      if (path === undefined) {
        return "not_found";
      }
      if (cursor !== undefined && !(await inHistory(source.repository, cursor, commit))) {
        return codes.invalid;
      }
      return page(source.repository, commit, path, cursor);
    };
    return workspaceAnswer(c, route, read);
  });
  return ["/history", "GET, HEAD"] as [string, string];
}
