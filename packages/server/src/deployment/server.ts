import type { GitRepository } from "@quasit/catalog";
import type { KeyValueStore, TriggerStore } from "@quasit/core";

import type { CheckRoute } from "../check/route.js";
import type { catalogHolder } from "../workspace/catalog-holder.js";
import { connectionGate } from "../connections/gate.js";
import type { ConnectionHolder } from "../connections/holder.js";
import type { Notifier } from "../runs/failure-notifier.js";
import type { ServerHost } from "../server/host.js";
import type { LogEntry } from "../triggers/run.js";
import type { Scheduler } from "../triggers/scheduler.js";
import type { ServerGate } from "../settings/server-gate.js";
import type { SettingsKeeper, StoredSettings } from "../settings/keeper.js";
import { settingsParts } from "../settings/parts.js";
import { workflowGate, type WorkflowHost } from "../workflows/gate.js";
import { workflowRun } from "../workflows/run.js";
import { workflowStates } from "../workflows/state.js";
import { treeSnapshot } from "../workspace/files.js";
import type { LoadedWorkspace } from "../workspace/load.js";
import { deployedTasks } from "../workspace/problem.js";

import { commitDeployment } from "./commit.js";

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
  /** With `--publish`, the full name of the branch `--ref` names, which a publish moves. */
  readonly branch?: string | undefined;
  /** The check of `POST /check`, which a publish runs over its draft. Without it nothing publishes. */
  readonly check?: CheckRoute["check"];
  /** The connections of the stored settings, which every run, check and listing holds while it lasts. */
  readonly connections: ConnectionHolder;
  /** The server settings of the stored settings, which every run reads as it starts. */
  readonly server: ServerGate;
  readonly keyValues: KeyValueStore;
  /** Where a settings write sets the secrets it carries, or undefined when the server keeps none. */
  readonly secrets?: WorkflowHost["secrets"];
  /** Where each workflow's trigger state is kept, which `GET /workflows/state` reads. */
  readonly stores: { readonly triggers: TriggerStore };
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  readonly closing: () => boolean;
  readonly keeper: SettingsKeeper;
  /** The settings document start-up runs. */
  readonly stored: StoredSettings;
  /** The scheduler, which has started before the API answers a write or a pull. */
  readonly scheduler: () => Pick<Scheduler, "replace" | "next" | "request">;
}

/**
 * What keeps the scheduler on the stored workflows and the runs on the stored connections over the tasks the server
 * runs, and the pull gate of a server that runs a commit, which a working tree has none of. The mount and task names
 * are checked against the connections that work at that moment.
 */
export function serverDeployment(deploying: Deploying) {
  const { host, repository, now, connections } = deploying;
  let { tasks } = deploying.loaded;
  const read = () => (repository === undefined ? treeSnapshot(host.workspace, tasks) : tasks.snapshot());
  const deployed = () => deployedTasks(read, host.workspace);
  const run: WorkflowHost["run"] = (next, idle) => {
    deploying.scheduler().replace(next, idle);
  };
  const gate = connectionGate(connections, deploying.log, deploying.notifier);
  const parts = settingsParts(gate, deploying.server);
  const gated = workflowGate({ ...deploying, deployed, run, parts }, deploying.stored);
  const states = workflowStates(gated.workflows, deploying.stores.triggers, deploying.scheduler);
  const workflows = { ...gated, states, runOnce: workflowRun(gated, deployed, deploying.scheduler) };
  /** As a settings write does, shutdown or not, since shutdown waits for every write before the connections close. */
  const reconnect = () =>
    workflows.queue.run(() => {
      parts.reconnect();
      return Promise.resolve();
    });
  if (repository === undefined || host.ref === undefined || now.commit === undefined) {
    return {
      pull: undefined,
      drain: workflows.queue.drain,
      workflows,
      connections: gate,
      source: undefined,
      reconnect,
    };
  }
  const commits = commitDeployment({
    ...deploying,
    repository,
    ref: deploying.branch ?? host.ref,
    commit: now.commit,
    workflows,
    swap: next => {
      tasks = next;
    },
  });
  return { ...commits, workflows, connections: gate, reconnect };
}
