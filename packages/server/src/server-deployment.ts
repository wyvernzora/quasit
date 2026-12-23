import type { GitRepository } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import type { KeyValueStore } from "@quasit/core";

import type { catalogHolder } from "./catalog-holder.js";
import type { Notifier } from "./failure-notifier.js";
import { checkedCatalog } from "./mount-names.js";
import { pullGate } from "./pull-gate.js";
import type { Scheduler } from "./scheduler.js";
import type { ServerHost } from "./server-host.js";
import type { LogEntry } from "./trigger-run.js";
import type { LoadedWorkspace } from "./workspace-load.js";

/** What the server runs now, which a pull changes. */
export interface Running {
  commit: string | undefined;
  tasks: number;
  triggers: number;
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
  /** The scheduler, once it has started. Pulls are answered only after that. */
  readonly scheduler: () => Scheduler | undefined;
}

/**
 * The pull gate of a server that runs a commit, which a working tree has none of, and the promise that resolves once a
 * pull asks for a restart. A pull that passes swaps the catalog
 * in one assignment and then moves the scheduler to the candidate's triggers. The mount and task names are checked against the
 * running connections, which are the candidate's, because a pull that changes `connections.yaml` needs a restart.
 */
export function serverDeployment(deploying: Deploying) {
  const { host, repository, now, catalog, connections } = deploying;
  const restart = Promise.withResolvers<undefined>();
  if (repository === undefined || host.ref === undefined || now.commit === undefined)
    return { pull: undefined, drain: () => Promise.resolve(), restart: restart.promise };
  const gate = pullGate({
    ...deploying,
    workspace: host.workspace,
    ref: host.ref,
    repository,
    env: host.env,
    commit: now.commit,
    counts: () => ({ tasks: now.tasks, triggers: now.triggers }),
    apply(candidate: LoadedWorkspace) {
      catalog.replace(checkedCatalog(candidate.tasks, connections, candidate.commit));
      deploying.scheduler()?.replace(candidate.triggers);
      Object.assign(now, { commit: candidate.commit, tasks: candidate.size, triggers: candidate.triggers.length });
    },
    restart: () => {
      restart.resolve(undefined);
    },
  });
  return { ...gate, restart: restart.promise };
}
