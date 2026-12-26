import type { GitRepository } from "@quasit/catalog";
import { codes, type KeyValueStore } from "@quasit/core";

import { storeDeployed } from "./deployment.js";
import type { Notifier } from "./failure-notifier.js";
import type { Queue } from "./one-at-a-time.js";
import { closedIf, type Pull, type PullAnswer, type Pulled, Refusal } from "./pull-answer.js";
import { candidateCommit, loadCandidate, refuseRewrite } from "./pull-candidate.js";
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
  /** Whether the files of `commit` did not load, so nothing works that a candidate could break. */
  readonly empty: boolean;
  /** Whether `commit` is stored as the deployed commit, which a candidate must then descend from. */
  readonly recorded: boolean;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Whether shutdown has begun. */
  readonly closing: () => boolean;
  /** The numbers of tasks and enabled workflows the server runs now. */
  readonly counts: () => { tasks: number; workflows: number };
  /** The queue that pulls share with settings writes. */
  readonly queue: Queue;
  /** Why the candidate's tasks cannot replace what runs now, if they cannot. */
  readonly breaks: WorkflowGate["breaks"];
  /** Make the runs that start from now on, and the workflows, use the candidate. */
  readonly apply: (candidate: LoadedWorkspace) => void;
}

/**
 * Move the deployed commit forward to what the ref names now, only to a commit that passes every check start-up makes
 * and breaks neither the failure task nor an enabled workflow that runs now. While the deployed commit's files do not
 * load, the ref's commit is loaded even when it is that one, and, when no earlier start stored the deployed commit,
 * even when it does not descend from it. Pulls run one at a time, in the queue settings writes share. A refusal changes
 * nothing, and is logged and notified.
 */
export function pullGate(host: GateHost) {
  const { repository, log } = host;
  let deployed = host.commit;
  let { empty } = host;
  /** Why no further pull can apply, if none can. */
  const ending = () => (host.closing() ? "The server is closing" : undefined);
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
    const ended = ending();
    if (ended !== undefined) throw new Refusal(codes.closed, ended);
    const to = await candidateCommit(repository, host.workspace, host.ref);
    // Checked again once the candidate is resolved, so a pull that resumes after shutdown began never answers success.
    const resumed = ending();
    if (resumed !== undefined) throw new Refusal(codes.closed, resumed, to);
    if (to === from && !empty) {
      log({ level: "info", msg: "pulled", from, to, ...host.counts() });
      return { commit: to, previous: from, changed: false };
    }
    if (host.recorded || !empty) await refuseRewrite(repository, from, to);
    const candidate = await loadCandidate(repository, to, host.working());
    const broken = host.breaks(candidate.snapshot);
    if (broken !== undefined) throw new Refusal("rejected", broken, to);
    const late = ending();
    if (late !== undefined) throw new Refusal(codes.closed, late, to);
    await storeDeployed(host.keyValues, to).catch((error: unknown) => {
      throw new Refusal(codes.unavailable, describe(error, "The deployed commit could not be stored"), to);
    });
    deployed = to;
    empty = false;
    host.apply(candidate);
    log({ level: "info", msg: "pulled", from, to, ...host.counts() });
    return { commit: to, previous: from, changed: true };
  }
  return {
    /** Pull once every pull asked for before has ended. Never rejects. */
    pull: (() => host.queue.run(attempt).catch((error: unknown) => refused(closedIf(ending(), error)))) satisfies Pull,
    /** Resolves once every pull and settings write asked for has ended. */
    drain: host.queue.drain,
  };
}
