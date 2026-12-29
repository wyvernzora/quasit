import type { PublishDraftBody } from "@quasit/api";
import type { CommitIdentity, GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import type { CheckRoute } from "../check/route.js";
import type { Deployer } from "../deployment/deployer.js";
import { busyCode, busyReason, type WorkspaceLock } from "../deployment/lock.js";
import type { DraftKeeper } from "../drafts/keeper.js";
import type { Queue } from "../server/one-at-a-time.js";
import { Refusal } from "../pull/answer.js";
import { overlayFault } from "../request/overlay.js";
import type { LogEntry } from "../triggers/run.js";

import { attemptPublish } from "./attempt.js";
import { type StalePaths, StaleRefusal } from "./draft.js";
import { CheckRefusal, type CheckSummary } from "./check-refusal.js";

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
  const steps = { host, repository, deployer, branch, log };
  const refused = (refusal: Refusal) => refusedAnswer(refusal, deployer, log);
  /** Publish as `request` asks, or refuse at once a pushed overlay the catalog refuses, or while the workspace is held. */
  return (request: PublishDraftBody, signal: AbortSignal): Promise<Published> => {
    const fault = request.overlay && overlayFault(request.overlay);
    if (fault !== undefined) {
      return Promise.resolve(refused(new Refusal(codes.invalid, fault)));
    }
    const held = host.lock.hold(() => host.queue.run(() => attemptPublish(steps, request, signal)));
    if (held === busyCode) {
      return Promise.resolve(refused(new Refusal(busyCode, busyReason)));
    }
    return held.catch((error: unknown) => {
      if (error instanceof Refusal) {
        return refused(error);
      }
      throw error;
    });
  };
}

/** A refusal changes nothing, so the deployed commit is still the one it was refused on. */
function refusedAnswer(refusal: Refusal, deployer: Deployer, log: PublishHost["log"]): Published {
  const { code, reason, to, answer } = refusal;
  const from = deployer.deployed();
  log({ level: "error", msg: "publish refused", code, from, ...(to !== undefined && { to }), reason });
  if (refusal instanceof CheckRefusal) {
    return { code, check: refusal.check };
  }
  if (refusal instanceof StaleRefusal) {
    return { code, paths: refusal.paths };
  }
  return code === codes.invalid || code === "rejected" ? { code, message: answer } : { code };
}

export type Publish = ReturnType<typeof publishGate>;
