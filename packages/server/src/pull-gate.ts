import type { GitRepository } from "@quasit/catalog";
import { codes, type KeyValueStore } from "@quasit/core";

import { storeDeployed } from "./deployment.js";
import type { Notifier } from "./failure-notifier.js";
import { candidateCommit, closedIf, configChanged, loadCandidate, Refusal, refuseRewrite } from "./pull-candidate.js";
import { describe } from "./stages.js";
import type { LogEntry } from "./trigger-run.js";
import type { LoadedWorkspace } from "./workspace-load.js";

/** The commit deployed now, the one before, whether the pull moved it and whether only a restart applies it. */
export interface PullAnswer {
  readonly commit: string;
  readonly previous: string;
  readonly changed: boolean;
  readonly restart: boolean;
}

/** A pull's answer, or the code it was refused with. */
export type Pulled = PullAnswer | { readonly code: Refusal["code"] };

export interface GateHost {
  readonly workspace: string;
  readonly ref: string;
  readonly repository: GitRepository;
  /** The environment start-up loaded `connections.yaml` with. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where the deployed commit is stored: the stores' `lockedKeyValues`, which a server that lost its lock cannot write. */
  readonly keyValues: KeyValueStore;
  /** The deployed commit at start-up. */
  readonly commit: string;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Whether shutdown has begun. */
  readonly closing: () => boolean;
  /** The numbers of tasks and triggers the server runs now. */
  readonly counts: () => { tasks: number; triggers: number };
  /** Make the runs that start from now on, and the triggers, use the candidate. */
  readonly apply: (candidate: LoadedWorkspace) => void;
}

/**
 * Move the deployed commit forward to what the ref names now, only to a commit that passes every check start-up makes.
 * Pulls run one at a time. A refusal changes nothing, and is logged and notified.
 */
export function pullGate(host: GateHost) {
  const { repository, log } = host;
  let deployed = host.commit;
  let queue = Promise.resolve();
  function refused(refusal: Refusal): Pulled {
    const { code, reason, to } = refusal;
    const named = { from: deployed, ...(to !== undefined && { to }) };
    log({ level: "error", msg: "pull refused", code, ...named, reason });
    // A closing engine admits no notification.
    if (code !== codes.closed) host.notifier.send({ event: "pull refused", code, ...named });
    return { code };
  }
  async function attempt(): Promise<PullAnswer> {
    const from = deployed;
    if (host.closing()) throw new Refusal(codes.closed, "The server is closing");
    const to = await candidateCommit(repository, host.workspace, host.ref);
    // Checked again once the candidate is resolved, so a pull that resumes after shutdown began never answers success.
    if (host.closing()) throw new Refusal(codes.closed, "The server is closing", to);
    if (to === from) {
      log({ level: "info", msg: "pulled", from, to, ...host.counts(), restart: false });
      return { commit: to, previous: from, changed: false, restart: false };
    }
    await refuseRewrite(repository, from, to);
    const candidate = await loadCandidate(repository, to, host.env);
    if (await configChanged(repository, from, to))
      throw new Refusal(
        "rejected",
        "quasit.yaml or connections.yaml changed, which the server applies only at start-up",
        to,
      );
    if (host.closing()) throw new Refusal(codes.closed, "The server is closing", to);
    await storeDeployed(host.keyValues, to).catch((error: unknown) => {
      throw new Refusal(codes.unavailable, describe(error, "The deployed commit could not be stored"), to);
    });
    deployed = to;
    host.apply(candidate);
    const { size: tasks, triggers } = candidate;
    log({ level: "info", msg: "pulled", from, to, tasks, triggers: triggers.length, restart: false });
    return { commit: to, previous: from, changed: true, restart: false };
  }
  return {
    /** Pull once every pull asked for before has ended. Never rejects. */
    pull: (): Promise<Pulled> => {
      const pulled = queue.then(attempt).catch((error: unknown) => refused(closedIf(host.closing(), error)));
      queue = pulled.then(() => undefined);
      return pulled;
    },
    /** Resolves once every pull asked for has ended. */
    drain: () => queue,
  };
}
