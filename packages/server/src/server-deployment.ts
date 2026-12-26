import type { GitRepository } from "@quasit/catalog";
import type { KeyValueStore } from "@quasit/core";

import type { catalogHolder } from "./catalog-holder.js";
import { connectionGate } from "./connection-gate.js";
import type { ConnectionHolder } from "./connection-holder.js";
import { draftsKeeper } from "./drafts-keeper.js";
import type { Notifier } from "./failure-notifier.js";
import { checkedCatalog } from "./mount-names.js";
import { pullGate } from "./pull-gate.js";
import type { ServerHost } from "./server-host.js";
import type { LogEntry } from "./trigger-run.js";
import type { Scheduler } from "./scheduler.js";
import type { ServerGate } from "./server-gate.js";
import type { SettingsKeeper, StoredSettings } from "./settings-keeper.js";
import { settingsParts } from "./settings-parts.js";
import { workflowGate } from "./workflow-gate.js";
import { treeSnapshot } from "./workspace-files.js";
import type { LoadedWorkspace } from "./workspace-load.js";
import { deployedTasks } from "./workspace-problem.js";

/** What the server runs now, which a pull changes. */
export interface Running {
  commit: string | undefined;
  tasks: number;
}

export interface Deploying {
  readonly host: ServerHost;
  /** The repository of a server that runs a commit, or undefined for a working tree. */
  readonly repository: GitRepository | undefined;
  readonly now: Running;
  readonly catalog: ReturnType<typeof catalogHolder>;
  /**
   * The workspace start-up runs. A write is weighed over the tasks `catalog` checks as they are, so a connection's name
   * they take breaks no write, but with the check start-up makes, so files that do not load leave no tasks.
   */
  readonly loaded: LoadedWorkspace;
  /** Whether an earlier start stored the commit of `loaded` as the deployed commit. */
  readonly recorded: boolean;
  /** The connections of the stored settings, which every run, check and listing holds while it lasts. */
  readonly connections: ConnectionHolder;
  /** The server settings of the stored settings, which every run reads as it starts. */
  readonly server: ServerGate;
  readonly keyValues: KeyValueStore;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  readonly closing: () => boolean;
  readonly keeper: SettingsKeeper;
  /** The settings document start-up runs. */
  readonly stored: StoredSettings;
  /** The scheduler, which has started before the API answers a write or a pull. */
  readonly scheduler: () => Pick<Scheduler, "replace">;
}

/**
 * What keeps the scheduler on the stored workflows and the runs on the stored connections over the tasks the server
 * runs, and the pull gate of a server that runs a commit, which a working tree has none of. A pull that passes swaps the catalog in one assignment and then moves the scheduler
 * and the connections to the same settings over the candidate's tasks. The mount and task names are checked against
 * the connections that work at that moment.
 */
export function serverDeployment(deploying: Deploying) {
  const { host, repository, now, catalog, connections } = deploying;
  let { tasks } = deploying.loaded;
  const read = () => (repository === undefined ? treeSnapshot(host.workspace, tasks) : tasks.snapshot());
  const deployed = () => deployedTasks(read, host.workspace);
  const run = (next: Parameters<Scheduler["replace"]>[0]) => {
    deploying.scheduler().replace(next);
  };
  const gate = connectionGate(connections, deploying.log, deploying.notifier);
  const parts = settingsParts(gate, deploying.server);
  const workflows = workflowGate({ ...deploying, deployed, run, parts }, deploying.stored);
  /** Work out the settings again over the tasks a save has changed, unless the read fails or shutdown has begun. */
  const reread = () =>
    workflows.queue
      .run(async () => {
        const found = await deployed();
        if (!deploying.closing()) workflows.apply(found);
      })
      .catch(() => undefined);
  if (repository === undefined || host.ref === undefined || now.commit === undefined)
    return { pull: undefined, drain: workflows.queue.drain, workflows, connections: gate, source: undefined, reread };
  const pulls = pullGate({
    ...deploying,
    workspace: host.workspace,
    ref: host.ref,
    repository,
    working: connections.names,
    commit: now.commit,
    empty: deploying.loaded.snapshot.problem !== undefined,
    recorded: deploying.recorded,
    counts: () => ({ tasks: now.tasks, workflows: workflows.count() }),
    queue: workflows.queue,
    breaks: next => deploying.server.breaks(next) ?? workflows.breaks(next),
    apply(candidate: LoadedWorkspace) {
      ({ tasks } = candidate);
      catalog.replace(checkedCatalog(tasks, connections.names, candidate.commit));
      workflows.apply(candidate.snapshot);
      Object.assign(now, { commit: candidate.commit, tasks: candidate.size });
    },
  });
  const drafts = host.publish === true ? draftsKeeper(deploying.keyValues) : undefined;
  return { ...pulls, workflows, connections: gate, source: { repository, commit: () => now.commit, drafts }, reread };
}
