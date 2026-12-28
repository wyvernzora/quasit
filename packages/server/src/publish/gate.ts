import type { CommitIdentity, GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import type { CheckRoute } from "../check/route.js";
import type { Deployer } from "../deployment/deployer.js";
import { busyCode, busyReason, type WorkspaceLock } from "../deployment/lock.js";
import type { DraftKeeper } from "../drafts/keeper.js";
import type { Queue } from "../server/one-at-a-time.js";
import { failedStep, Refusal } from "../pull/answer.js";
import { describe } from "../server/stages.js";
import type { LogEntry } from "../triggers/run.js";

import { publishable, type StalePaths, StaleRefusal } from "./draft.js";
import { CheckRefusal, type CheckSummary, type PublishAsk, publishRequest } from "./request.js";

export interface PublishHost {
  readonly repository: GitRepository;
  /** The full name of the local branch `--ref` named at start-up, which a publish moves. */
  readonly branch: string;
  readonly drafts: DraftKeeper;
  /** What holds the deployed commit and moves it, as a pull does. */
  readonly deployer: Deployer;
  /** The queue that pulls share with settings writes. */
  readonly queue: Queue;
  readonly lock: WorkspaceLock;
  /** The check of `POST /check`. */
  readonly check: CheckRoute["check"];
  /** The author and committer the settings name now. */
  readonly publisher: () => CommitIdentity;
  readonly counts: () => { tasks: number; workflows: number };
  readonly log: (entry: LogEntry) => void;
}

/** A publish's answer, or its refusal: a code, with the rule or the reason, what the check found or the stale paths. */
export type Published =
  | { readonly commit: string; readonly previous: string }
  | ({ readonly code: Refusal["code"]; readonly message?: string; readonly check?: CheckSummary } & StalePaths);

/**
 * Publish the draft, or push files over a clean draft: check them as `POST /check` does, write them as one commit on
 * the deployed commit, move the branch and deploy the commit with the pull's own steps. A publish holds the workspace lock until it has deployed or been refused,
 * and runs in the queue pulls and settings writes share. A refusal at any step leaves the deployed commit, the branch,
 * the draft and what runs as they were. A check that stops rejects with its error, which nothing else does.
 */
export function publishGate(host: PublishHost) {
  const { repository, deployer, branch, log } = host;
  async function attempt(request: PublishAsk, signal: AbortSignal) {
    const { message } = request;
    const from = deployer.deployed();
    const ended = deployer.ending();
    if (ended !== undefined) throw new Refusal(codes.closed, ended);
    const { overlay, version } = await publishable(host, request, from);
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
    log({ level: "info", msg: "published", version, from, to, ...host.counts() });
    await host.drafts.published(to, version).catch((error: unknown) => {
      const reason = describe(error, "The draft could not be stored");
      log({ level: "error", msg: "draft not stored", version, reason });
    });
    return { commit: to, previous: from };
  }
  /** A refusal changes nothing, so the deployed commit is still the one it was refused on. */
  function refused(refusal: Refusal): Published {
    const { code, reason, to, answer } = refusal;
    const from = deployer.deployed();
    log({ level: "error", msg: "publish refused", code, from, ...(to !== undefined && { to }), reason });
    if (refusal instanceof CheckRefusal) return { code, check: refusal.check };
    if (refusal instanceof StaleRefusal) return { code, paths: refusal.paths };
    return code === codes.invalid || code === "rejected" ? { code, message: answer } : { code };
  }
  /** Publish the draft as `body` asks, or refuse at once while the workspace is held. */
  return (body: unknown, signal: AbortSignal): Promise<Published> => {
    let request: PublishAsk;
    try {
      request = publishRequest(body);
    } catch (error) {
      return Promise.resolve(refused(error as Refusal));
    }
    const held = host.lock.hold(() => host.queue.run(() => attempt(request, signal)));
    if (held === busyCode) return Promise.resolve(refused(new Refusal(busyCode, busyReason)));
    return held.catch((error: unknown) => {
      if (error instanceof Refusal) return refused(error);
      throw error;
    });
  };
}

export type Publish = ReturnType<typeof publishGate>;
