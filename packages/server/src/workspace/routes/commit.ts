import type { Hono } from "hono";

import type { CommitSummary, GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { fail, failure } from "../../api/failure.js";
import { bounded } from "../../check/queue.js";
import { checked } from "../../request/check.js";

/** The repository a server that runs a commit reads, and the commit it runs now, which a pull or a publish moves. */
export interface DeployedCommit {
  readonly repository: GitRepository;
  readonly commit: () => string | undefined;
}

/**
 * `GET /commit` lets a client learn what the server runs without paying for a live listing: the deployed commit, even
 * one whose files do not load, which is the commit a pull moves from, with its subject and committer date read from
 * the repository on each request. A server that reads a working tree names none. A repository that cannot be read is
 * `unavailable`. Git is waited for as `GET /files` waits for its read, within a check's deadline unless `timeoutMs` is
 * given and while the client stays, so a git that hangs is answered `timeout`.
 */
export function commitRoute(app: Hono, source: DeployedCommit | undefined, timeoutMs = checkLimits.timeoutMs) {
  app.get("/commit", checked("readCommit"), async c => {
    const commit = source?.commit();
    if (!source || commit === undefined) {
      return c.json({});
    }
    const read = () => source.repository.commits(commit, 1).catch((): CommitSummary[] => []);
    try {
      const [described] = await bounded(Date.now() + timeoutMs, c.req.raw.signal, read);
      return described ? c.json(described) : fail(c, codes.unavailable);
    } catch (error) {
      return failure(c, error);
    }
  });
}
