import type { GitRepository } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import type { KeyValueStore } from "@quasit/core";

import type { catalogHolder } from "./catalog-holder.js";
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
  /** The connections the server runs with, which a pull that applies while running leaves unchanged. */
  readonly connections: Connections;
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
 * What keeps the scheduler on the stored workflows over the tasks the server runs, the pull gate of a server that runs a
 * commit, which a working tree has none of, and the promise that resolves once a pull asks for a restart. A pull that passes swaps the catalog in one assignment and then moves the scheduler to the
 * same workflows over the candidate's tasks. The mount and task names are checked against the running connections,
 * which are the candidate's, because a pull that changes `connections.yaml` needs a restart.
 */
export function serverDeployment(deploying: Deploying) {
  const { host, repository, now, catalog, connections } = deploying;
  const tasks = async () => (await catalog.snapshot()).tasks;
  const run = (next: Parameters<Scheduler["replace"]>[0]) => {
    deploying.scheduler().replace(next);
  };
  let restarting = () => false;
  const workflows = workflowGate({ ...deploying, tasks, run, restarting: () => restarting() }, deploying.stored);
  const restart = Promise.withResolvers<undefined>();
  if (repository === undefined || host.ref === undefined || now.commit === undefined)
    return { pull: undefined, drain: workflows.queue.drain, restart: restart.promise, workflows };
  const gate = pullGate({
    ...deploying,
    workspace: host.workspace,
    ref: host.ref,
    repository,
    env: host.env,
    commit: now.commit,
    counts: () => ({ tasks: now.tasks, workflows: workflows.count() }),
    queue: workflows.queue,
    breaks: workflows.breaks,
    apply(candidate: LoadedWorkspace) {
      catalog.replace(checkedCatalog(candidate.tasks, connections, candidate.commit));
      workflows.apply(candidate.snapshot);
      Object.assign(now, { commit: candidate.commit, tasks: candidate.size });
    },
    restart: () => {
      restart.resolve(undefined);
    },
  });
  ({ restarting } = gate);
  return { ...gate, restart: restart.promise, workflows };
}
