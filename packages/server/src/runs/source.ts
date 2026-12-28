import type { Hono } from "hono";

import { type GitRepository, taskSources } from "@quasit/catalog";
import { codes, type RunReader } from "@quasit/core";

import { fail } from "../api/failure.js";
import { checked } from "../request/check.js";
import { taskFormats } from "../server/drivers.js";

/** The path of a task's source through a run, where the task's name, which may hold slashes, is the rest of the path. */
export const sourcePath = "/runs/:runId/source/:task{.+}";

/**
 * `GET /runs/<runId>/source/<task>` answers the files of a task at the commit the run recorded, read from the
 * repository, so a trace can be read beside the code that ran after the deployed commit has moved on. Any task at that
 * commit is readable, since the commit pins the whole workspace. A run, a commit or a task that is not there is
 * `not_found`, and so is any task of a run under an overlay; a repository that holds the commit but cannot be read
 * through it is `internal`.
 */
export function sourceRoute(app: Hono, reader: RunReader, repository: GitRepository) {
  // A commit never changes, and a reader asks for several tasks of one commit, so its load is shared until it fails.
  // ponytail: only the commit asked for last is kept, and requests for different commits at once each load.
  let kept: { commit: string; sources: ReturnType<typeof taskSources> } | undefined;
  const load = (commit: string) => {
    if (kept?.commit === commit) {
      return kept.sources;
    }
    const sources = taskSources(taskFormats, repository, commit);
    kept = { commit, sources };
    sources.catch(() => {
      if (kept?.sources === sources) {
        kept = undefined;
      }
    });
    return sources;
  };
  app.get(sourcePath, checked("readTaskSource"), async c => {
    const run = await reader.read(c.req.param("runId"));
    // A run under an overlay executed files that no commit holds, and they are not stored.
    const commit = run?.overlayDigest === undefined ? run?.commit : undefined;
    if (commit === undefined) {
      return fail(c, "not_found");
    }
    const task = c.req.param("task");
    let files;
    try {
      // Asked every time, so a commit that has been lost is not_found even while its load is kept.
      files = (await repository.holds(commit)) ? (await load(commit)).get(task) : undefined;
    } catch {
      return fail(c, codes.internal);
    }
    return files ? c.json({ task, commit, files }) : fail(c, "not_found");
  });
}
