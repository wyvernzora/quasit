import type { GitRepository } from "@quasit/catalog";
import { codes, type KeyValueStore } from "@quasit/core";

import { Refusal } from "../pull/answer.js";
import { loadCandidate } from "../pull/candidate.js";
import { describe } from "../server/stages.js";
import type { WorkflowGate } from "../workflows/gate.js";
import type { LoadedWorkspace } from "../workspace/load.js";

import { storeDeployed } from "./deployed-commit.js";

export interface DeployerHost {
  readonly repository: GitRepository;
  /** The names of the working connections, which a candidate's mounts and task names may not take. */
  readonly working: () => readonly string[];
  /** Where the deployed commit is stored: the stores' `lockedKeyValues`, which a server that lost its lock cannot write. */
  readonly keyValues: KeyValueStore;
  /** The deployed commit at start-up. */
  readonly commit: string;
  /** Whether the files of `commit` did not load, so nothing works that a candidate could break. */
  readonly empty: boolean;
  /** Whether shutdown has begun. */
  readonly closing: () => boolean;
  /** Why the candidate's tasks cannot replace what runs now, if they cannot. */
  readonly breaks: WorkflowGate["breaks"];
  /** Make the runs that start from now on, and the workflows, use the candidate. */
  readonly apply: (candidate: LoadedWorkspace) => void;
}

export type Deployer = ReturnType<typeof deployer>;

/**
 * The one owner of the deployed commit, and the one way it moves: load a candidate as start-up would, refuse it if it
 * breaks the failure task or an enabled workflow that works now, store it and switch to it. Each step's refusal is a
 * `Refusal` that changes nothing. The caller runs it in the queue that settings writes share.
 */
export function deployer(host: DeployerHost) {
  let deployed = host.commit;
  let { empty } = host;
  /** Why no further deployment can apply, if none can. */
  const ending = () => (host.closing() ? "The server is closing" : undefined);
  return {
    deployed: () => deployed,
    /** Whether the deployed commit's files did not load. */
    empty: () => empty,
    ending,
    /**
     * Deploy `to`, or reject with the `Refusal` of the step that refused it. `before` runs once `to` has passed every
     * check, before it is stored, and a rejection there changes nothing either: a publish moves its branch there.
     */
    async deploy(to: string, before: () => Promise<void> = () => Promise.resolve()) {
      const candidate = await loadCandidate(host.repository, to, host.working());
      const broken = host.breaks(candidate.snapshot);
      if (broken !== undefined) {
        throw new Refusal("rejected", broken, to);
      }
      const late = ending();
      if (late !== undefined) {
        throw new Refusal(codes.closed, late, to);
      }
      await before();
      await storeDeployed(host.keyValues, to).catch((error: unknown) => {
        throw new Refusal(codes.unavailable, describe(error, "The deployed commit could not be stored"), to);
      });
      deployed = to;
      empty = false;
      host.apply(candidate);
    },
  };
}
