import type { GitRepository } from "@quasit/catalog";
import { codes, type KeyValueStore } from "@quasit/core";

import { storeDeployed } from "./deployment.js";
import type { Notifier } from "./failure-notifier.js";
import type { Queue } from "./one-at-a-time.js";
import { closedIf, type Pull, type PullAnswer, type Pulled, Refusal } from "./pull-answer.js";
import { candidateCommit, configChanged, loadCandidate, refuseRewrite } from "./pull-candidate.js";
import { describe } from "./stages.js";
import type { LogEntry } from "./trigger-run.js";
import type { WorkflowGate } from "./workflow-gate.js";
import type { LoadedWorkspace } from "./workspace-load.js";

export interface GateHost {
  readonly workspace: string;
  readonly ref: string;
  readonly repository: GitRepository;
  /** The names of the working connections, which a candidate's mounts and task names may not take. */
  readonly working: () => readonly string[];
  /** Where the deployed commit is stored: the stores' `lockedKeyValues`, which a server that lost its lock cannot write. */
  readonly keyValues: KeyValueStore;
  /** The deployed commit at start-up. */
  readonly commit: string;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Whether shutdown has begun. */
  readonly closing: () => boolean;
  /** The numbers of tasks and enabled workflows the server runs now. */
  readonly counts: () => { tasks: number; workflows: number };
  /** The queue that pulls share with settings writes. */
  readonly queue: Queue;
  /** The first enabled workflow that runs now and that the candidate's tasks would break. */
  readonly breaks: WorkflowGate["breaks"];
  /** Make the runs that start from now on, and the workflows, use the candidate. */
  readonly apply: (candidate: LoadedWorkspace) => void;
  /** Ask for a restart, which applies a stored commit whose configuration the running server cannot change. */
  readonly restart: () => void;
}

/**
 * Move the deployed commit forward to what the ref names now, only to a commit that passes every check start-up makes
 * and breaks no enabled workflow that runs now. Pulls run one at a time, in the queue settings writes share. A refusal
 * changes nothing, and is logged and notified.
 */
export function pullGate(host: GateHost) {
  const { repository, log } = host;
  let deployed = host.commit;
  let restarting = false;
  /** Why no further pull can apply, if none can. */
  const ending = () => (restarting ? "The server is restarting" : host.closing() ? "The server is closing" : undefined);
  function refused(refusal: Refusal): Pulled {
    const { code, reason, to } = refusal;
    const named = { from: deployed, ...(to !== undefined && { to }) };
    log({ level: "error", msg: "pull refused", code, ...named, reason });
    // A closing engine admits no notification.
    if (code !== codes.closed) host.notifier.send({ event: "pull refused", code, ...named });
    return { code };
  }
  async function attempt(answered: Promise<unknown>): Promise<PullAnswer> {
    const from = deployed;
    const ended = ending();
    if (ended !== undefined) throw new Refusal(codes.closed, ended);
    const to = await candidateCommit(repository, host.workspace, host.ref);
    // Checked again once the candidate is resolved, so a pull that resumes after shutdown began never answers success.
    const resumed = ending();
    if (resumed !== undefined) throw new Refusal(codes.closed, resumed, to);
    if (to === from) {
      log({ level: "info", msg: "pulled", from, to, ...host.counts(), restart: false });
      return { commit: to, previous: from, changed: false, restart: false };
    }
    await refuseRewrite(repository, from, to);
    const candidate = await loadCandidate(repository, to, host.working());
    const broken = host.breaks(candidate.snapshot);
    if (broken) throw new Refusal("rejected", `Workflow ${broken.id}: ${broken.problem.message}`, to);
    const restart = await configChanged(repository, from, to);
    const late = ending();
    if (late !== undefined) throw new Refusal(codes.closed, late, to);
    await storeDeployed(host.keyValues, to).catch((error: unknown) => {
      throw new Refusal(codes.unavailable, describe(error, "The deployed commit could not be stored"), to);
    });
    deployed = to;
    // The running server keeps its commit until the restart, which runs the stored one.
    restarting = restart;
    if (restart) void answered.then(host.restart);
    else host.apply(candidate);
    // What the server runs now: the candidate once switched, and until a restart the commit it ran before.
    log({ level: "info", msg: "pulled", from, to, ...host.counts(), restart });
    return { commit: to, previous: from, changed: true, restart };
  }
  return {
    /** Pull once every pull asked for before has ended. Never rejects. */
    pull: ((answered = Promise.resolve()) => {
      // A connection that ended before the answer was written still lets the restart go ahead.
      const settled = answered.catch(() => undefined);
      return host.queue.run(() => attempt(settled)).catch((error: unknown) => refused(closedIf(ending(), error)));
    }) satisfies Pull,
    /** Resolves once every pull and settings write asked for has ended. */
    drain: host.queue.drain,
    /** Whether a pull has stored a commit that only a restart applies. */
    restarting: () => restarting,
  };
}
