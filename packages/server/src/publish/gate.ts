import type { CommitIdentity, GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import type { CheckRoute } from "../check/route.js";
import type { Deployer } from "../deployment/deployer.js";
import type { DraftsKeeper } from "../drafts/keeper.js";
import type { Queue } from "../server/one-at-a-time.js";
import { failedStep, Refusal } from "../pull/answer.js";
import { describe } from "../server/stages.js";
import type { LogEntry } from "../triggers/run.js";

import { publishable, type StalePaths, StaleRefusal } from "./draft.js";
import { CheckRefusal, type CheckSummary, publishRequest } from "./request.js";

export interface PublishHost {
  readonly repository: GitRepository;
  /** The full name of the local branch `--ref` named at start-up, which a publish moves. */
  readonly branch: string;
  readonly drafts: DraftsKeeper;
  /** What holds the deployed commit and moves it, as a pull does. */
  readonly deployer: Deployer;
  /** The queue that pulls share with settings writes. */
  readonly queue: Queue;
  /** The check of `POST /check`. */
  readonly check: CheckRoute["check"];
  /** The author and committer the settings name now. */
  readonly publisher: () => CommitIdentity;
  readonly counts: () => { tasks: number; workflows: number };
  readonly log: (entry: LogEntry) => void;
}

/** A publish's answer, or its refusal: a code, with the rule or the reason, what the check found or the stale paths. */
export type Published =
  | { readonly commit: string; readonly previous: string; readonly draft: string }
  | ({ readonly code: Refusal["code"]; readonly message?: string; readonly check?: CheckSummary } & StalePaths);

/**
 * Publish a draft: check it as `POST /check` does, write it as one commit on the deployed commit, move the branch and
 * deploy the commit with the pull's own steps. Publishes run one at a time, in the queue pulls and settings writes
 * share, and a refusal at any step leaves the deployed commit, the branch, the draft and what runs as they were. A
 * check that stops rejects with its error, which nothing else does.
 */
export function publishGate(host: PublishHost) {
  const { repository, deployer, branch, log } = host;
  async function attempt(name: string, request: ReturnType<typeof publishRequest>, signal: AbortSignal) {
    const { version, message } = request;
    const from = deployer.deployed();
    const ended = deployer.ending();
    if (ended !== undefined) throw new Refusal(codes.closed, ended);
    const overlay = await publishable(host, { name, ...request }, from);
    const checked = await host.check(overlay, signal);
    if (!checked.ok) throw new CheckRefusal(checked);
    const author = host.publisher();
    const to = await repository.commit({ parent: from, overlay, author, message }).catch((error: unknown) => {
      throw failedStep(error, "The commit could not be written");
    });
    let advanced = false;
    await deployer
      .deploy(to, async () => {
        const moved = await repository.advance(branch, from, to).catch((error: unknown) => {
          throw new Refusal(codes.unavailable, describe(error, "The branch could not be moved"), to);
        });
        if (!moved) throw new Refusal("behind", `${branch} moved away from the deployed commit meanwhile`, to);
        advanced = true;
      })
      .catch((error: unknown) => {
        if (!advanced || !(error instanceof Refusal)) throw error;
        const ahead = `; ${branch} is at ${to.slice(0, 12)}, one commit ahead of the deployed commit, which a pull deploys`;
        throw new Refusal(error.code, error.reason + ahead, to);
      });
    log({ level: "info", msg: "published", draft: name, from, to, ...host.counts() });
    // At its version only, so a write made while this publish ran is kept.
    await host.drafts.delete(name, version).catch((error: unknown) => {
      const reason = describe(error, "The draft could not be deleted");
      log({ level: "error", msg: "draft not deleted", draft: name, reason });
    });
    return { commit: to, previous: from, draft: name };
  }
  /** A refusal changes nothing, so the deployed commit is still the one it was refused on. */
  function refused(name: string, refusal: Refusal): Published {
    const { code, reason, to, answer } = refusal;
    const from = deployer.deployed();
    log({ level: "error", msg: "publish refused", code, draft: name, from, ...(to !== undefined && { to }), reason });
    if (refusal instanceof CheckRefusal) return { code, check: refusal.check };
    if (refusal instanceof StaleRefusal) return { code, paths: refusal.paths };
    return code === codes.invalid || code === "rejected" ? { code, message: answer } : { code };
  }
  /** Publish the draft `name` as `body` asks, once everything queued before has ended. */
  return (name: string, body: unknown, signal: AbortSignal): Promise<Published> => {
    let request: ReturnType<typeof publishRequest>;
    try {
      request = publishRequest(body);
    } catch (error) {
      return Promise.resolve(refused(name, error as Refusal));
    }
    const work = () => attempt(name, request, signal);
    return host.queue.run(work).catch((error: unknown) => {
      if (error instanceof Refusal) return refused(name, error);
      throw error;
    });
  };
}

export type Publish = ReturnType<typeof publishGate>;
