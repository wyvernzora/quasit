import type { GitRepository, OverlayCatalog } from "@quasit/catalog";
import type { KeyValueStore } from "@quasit/core";

import type { catalogHolder } from "./catalog-holder.js";
import { connectionGate } from "./connection-gate.js";
import type { ConnectionHolder } from "./connection-holder.js";
import type { Notifier } from "./failure-notifier.js";
import { checkedCatalog } from "./mount-names.js";
import { pullGate } from "./pull-gate.js";
import type { ServerHost } from "./server-host.js";
import type { LogEntry } from "./trigger-run.js";
import type { Scheduler } from "./scheduler.js";
import type { SettingsKeeper, StoredSettings } from "./settings-keeper.js";
import { workflowGate } from "./workflow-gate.js";
import type { LoadedWorkspace } from "./workspace-load.js";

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
  /** The tasks `catalog` checks, which a write is weighed over as they are, so a name they take breaks no write. */
  readonly tasks: OverlayCatalog;
  /** The connections of the stored settings, which every run, check and listing holds while it lasts. */
  readonly connections: ConnectionHolder;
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
 * runs, the pull gate of a server that runs a commit, which a working tree has none of, and the promise that resolves
 * once a pull asks for a restart. A pull that passes swaps the catalog in one assignment and then moves the scheduler
 * and the connections to the same settings over the candidate's tasks. The mount and task names are checked against
 * the connections that work at that moment.
 */
export function serverDeployment(deploying: Deploying) {
  const { host, repository, now, catalog, connections } = deploying;
  let tasks = deploying.tasks;
  const deployed = () => tasks.snapshot();
  const run = (next: Parameters<Scheduler["replace"]>[0]) => {
    deploying.scheduler().replace(next);
  };
  let restarting = () => false;
  const gate = connectionGate(connections, deploying.log, deploying.notifier);
  const hosted = { ...deploying, deployed, run, connections: gate, restarting: () => restarting() };
  const workflows = workflowGate(hosted, deploying.stored);
  const restart = Promise.withResolvers<undefined>();
  if (repository === undefined || host.ref === undefined || now.commit === undefined)
    return { pull: undefined, drain: workflows.queue.drain, restart: restart.promise, workflows, connections: gate };
  const pulls = pullGate({
    ...deploying,
    workspace: host.workspace,
    ref: host.ref,
    repository,
    working: connections.names,
    commit: now.commit,
    counts: () => ({ tasks: now.tasks, workflows: workflows.count() }),
    queue: workflows.queue,
    breaks: workflows.breaks,
    apply(candidate: LoadedWorkspace) {
      ({ tasks } = candidate);
      catalog.replace(checkedCatalog(tasks, connections.names, candidate.commit));
      workflows.apply(candidate.snapshot);
      Object.assign(now, { commit: candidate.commit, tasks: candidate.size });
    },
    restart: () => {
      restart.resolve(undefined);
    },
  });
  ({ restarting } = pulls);
  return { ...pulls, restart: restart.promise, workflows, connections: gate };
}
