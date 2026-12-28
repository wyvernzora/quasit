import type { GitRepository, OverlayCatalog } from "@quasit/catalog";

import { draftKeeper } from "../drafts/keeper.js";
import { checkedCatalog } from "../check/mount-names.js";
import { publishGate, type PublishHost } from "../publish/gate.js";
import { pullGate } from "../pull/gate.js";
import { defaultPublisher } from "../settings/sections/server.js";
import type { WorkflowGate } from "../workflows/gate.js";
import type { LoadedWorkspace } from "../workspace/load.js";

import type { Deploying } from "./server.js";
import { deployer } from "./deployer.js";
import { workspaceLock } from "./lock.js";

export interface CommitDeploying extends Deploying {
  readonly repository: GitRepository;
  readonly ref: string;
  /** The deployed commit at start-up. */
  readonly commit: string;
  readonly workflows: WorkflowGate;
  /** Make the tasks a settings write is checked against the candidate's. */
  readonly swap: (tasks: OverlayCatalog) => void;
}

/**
 * The pull gate of a server that runs a commit, over the deployer that owns its deployed commit, and with `--publish`
 * its draft and what publishes it, over the same deployer, so a publish deploys as a pull does. A candidate that passes swaps the catalog in one assignment and then moves the scheduler and the
 * connections to the same settings over its tasks.
 */
export function commitDeployment(deploying: CommitDeploying) {
  const { host, repository, now, workflows } = deploying;
  const commits = commitDeployer(deploying);
  const counts = () => ({ tasks: now.tasks, workflows: workflows.count() });
  const lock = workspaceLock();
  const pulls = pullGate({
    ...deploying,
    workspace: host.workspace,
    counts,
    queue: workflows.queue,
    lock,
    deployer: commits,
  });
  const drafts = host.publish === true ? draftKeeper(deploying.keyValues, commits.deployed, lock.held) : undefined;
  const publish = drafts && commitPublish(deploying, { drafts, deployer: commits, lock, counts });
  return { ...pulls, source: { repository, commit: () => now.commit, drafts, publish } };
}

function commitDeployer(deploying: CommitDeploying) {
  const { now, catalog, connections, workflows } = deploying;
  return deployer({
    ...deploying,
    working: connections.names,
    empty: deploying.loaded.snapshot.problem !== undefined,
    breaks: next => deploying.server.breaks(next) ?? workflows.breaks(next),
    apply(candidate: LoadedWorkspace) {
      deploying.swap(candidate.tasks);
      catalog.replace(checkedCatalog(candidate.tasks, connections.names, candidate.commit));
      workflows.apply(candidate.snapshot);
      Object.assign(now, { commit: candidate.commit, tasks: candidate.size });
    },
  });
}

/** What publishes the draft, when the server has the branch it moves and the check it runs. */
function commitPublish(
  deploying: CommitDeploying,
  shared: Pick<PublishHost, "drafts" | "deployer" | "lock" | "counts">,
) {
  const { branch, check } = deploying;
  if (branch === undefined || check === undefined) {
    return undefined;
  }
  return publishGate({
    ...deploying,
    branch,
    check,
    drafts: shared.drafts,
    deployer: shared.deployer,
    queue: deploying.workflows.queue,
    lock: shared.lock,
    publisher: () => deploying.server.settings().publisher ?? defaultPublisher,
    counts: shared.counts,
  });
}
