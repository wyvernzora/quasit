import type { GitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import type { Deployer } from "../deployment/deployer.js";
import { busyCode, busyReason, type WorkspaceLock } from "../deployment/lock.js";
import type { Notifier } from "../runs/failure-notifier.js";
import type { Queue } from "../server/one-at-a-time.js";
import type { LogEntry } from "../triggers/run.js";

import { closedIf, type Pull, type PullAnswer, type Pulled, Refusal } from "./answer.js";
import { candidateCommit, refuseRewrite } from "./candidate.js";

export interface GateHost {
  readonly workspace: string;
  readonly ref: string;
  readonly repository: GitRepository;
  /** Whether the deployed commit at start-up is stored as such, which a candidate must then descend from. */
  readonly recorded: boolean;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** The numbers of tasks and enabled workflows the server runs now. */
  readonly counts: () => { tasks: number; workflows: number };
  /** The queue that pulls share with settings writes. */
  readonly queue: Queue;
  /** The lock a pull holds while it runs, which publishes share. */
  readonly lock: WorkspaceLock;
  /** What holds the deployed commit and moves it. */
  readonly deployer: Deployer;
}

/** Log `refusal`, notify it unless the server is closing or the workspace was busy, and answer its code. */
function refusedPull(host: GateHost, refusal: Refusal): Pulled {
  const { code, reason, to } = refusal;
  const named = { from: host.deployer.deployed(), ...(to !== undefined && { to }) };
  host.log({ level: "error", msg: "pull refused", code, ...named, reason });
  // A closing engine admits no notification, and a busy workspace refused a pull that can be asked for again.
  if (code !== codes.closed && code !== busyCode) {
    host.notifier.send({ event: "pull refused", code, ...named });
  }
  return { code };
}

/**
 * Move the deployed commit forward to what the ref names now, only to a commit that passes every check start-up makes
 * and breaks neither the failure task nor an enabled workflow that runs now. While the deployed commit's files do not
 * load, the ref's commit is loaded even when it is that one, and, when no earlier start stored the deployed commit,
 * even when it does not descend from it. A pull holds the workspace lock while it runs, so one asked for while a publish
 * or another pull holds it is refused at once, and runs in the queue settings writes share. A refusal changes nothing,
 * and is logged, and notified unless the server is closing or the workspace was busy.
 */
export function pullGate(host: GateHost) {
  const { repository, log, deployer } = host;
  const { ending } = deployer;
  const refused = (refusal: Refusal) => refusedPull(host, refusal);
  async function attempt(): Promise<PullAnswer> {
    const from = deployer.deployed();
    const ended = ending();
    if (ended !== undefined) {
      throw new Refusal(codes.closed, ended);
    }
    const to = await candidateCommit(repository, host.workspace, host.ref);
    // Checked again once the candidate is resolved, so a pull that resumes after shutdown began never answers success.
    const resumed = ending();
    if (resumed !== undefined) {
      throw new Refusal(codes.closed, resumed, to);
    }
    if (to === from && !deployer.empty()) {
      log({ level: "info", msg: "pulled", from, to, ...host.counts() });
      return { commit: to, previous: from, changed: false };
    }
    if (host.recorded || !deployer.empty()) {
      await refuseRewrite(repository, from, to);
    }
    await deployer.deploy(to);
    log({ level: "info", msg: "pulled", from, to, ...host.counts() });
    return { commit: to, previous: from, changed: true };
  }
  /** Pull, or refuse at once while the workspace is held. Never rejects. */
  const pull: Pull = () => {
    const held = host.lock.hold(() => host.queue.run(attempt));
    if (held === busyCode) {
      return Promise.resolve(refused(new Refusal(busyCode, busyReason)));
    }
    return held.catch((error: unknown) => refused(closedIf(ending(), error)));
  };
  return {
    pull,
    /** Resolves once every pull and settings write asked for has ended. */
    drain: host.queue.drain,
  };
}
