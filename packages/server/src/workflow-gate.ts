import { isDeepStrictEqual } from "node:util";

import { codes } from "@quasit/core";

import type { ConnectionGate } from "./connection-gate.js";
import type { Deployed } from "./connection-problems.js";
import type { Notifier } from "./failure-notifier.js";
import { oneAtATime } from "./one-at-a-time.js";
import type { Settings } from "./settings-document.js";
import type { SettingsKeeper, StoredSettings } from "./settings-keeper.js";
import type { LogEntry } from "./trigger-run.js";
import type { ServerTrigger } from "./triggers.js";
import { type BrokenWorkflow, workflowTriggers } from "./workflow-check.js";

export interface WorkflowHost {
  readonly keeper: SettingsKeeper;
  /** The tasks and mounts the server runs now, which a settings write is checked against. */
  readonly deployed: () => Promise<Deployed>;
  /** What keeps the runs on the stored connections. */
  readonly connections: ConnectionGate;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Whether a restart is pending, after which the tasks a write is checked against are no longer the ones that run. */
  readonly restarting: () => boolean;
  /** Make the scheduler run these triggers in place of the ones it runs. */
  readonly run: (triggers: readonly ServerTrigger[]) => void;
}

/**
 * What a settings write did: stored the document, or refused it with a rule, a conflict, an unavailable store or, once a
 * pull has asked for a restart, as closed.
 */
export type Written =
  { stored: StoredSettings } | { refused: string } | "conflict" | typeof codes.unavailable | typeof codes.closed;

/**
 * Keep the scheduler on the enabled workflows of the stored settings, `stored` at start-up, and the runs on its
 * connections. A workflow that breaks a rule over the tasks it runs over is broken: it starts nothing, and is logged
 * and notified once when it becomes so. Settings writes, and the pulls that share `queue`, run one at a time.
 */
export function workflowGate(host: WorkflowHost, stored: StoredSettings) {
  const queue = oneAtATime();
  let { workflows, connections } = stored.settings;
  let broken: readonly BrokenWorkflow[] = [];
  /** Work out again which workflows and connections are broken over `deployed`, report the new ones, run the rest. */
  function apply(deployed: Deployed) {
    host.connections.apply(connections, deployed);
    const checked = workflowTriggers(workflows, deployed.tasks);
    const before = new Set(broken.map(({ id }) => id));
    for (const { id, name, problem } of checked.broken) {
      if (before.has(id)) continue;
      host.log({ level: "error", msg: "workflow broken", workflow: id, name, code: problem.code });
      host.notifier.send({ event: "workflow broken", workflow: id, name, code: problem.code });
    }
    broken = checked.broken;
    host.run(checked.triggers);
  }
  /**
   * Store `settings` over `version` and run on it, unless the connections refuse it or an enabled workflow that is new,
   * or differs from the stored one with its ID, breaks a rule: one that comes back broken and unchanged is stored.
   */
  async function write(version: number, settings: Settings): Promise<Written> {
    if (host.restarting()) return codes.closed;
    let current: StoredSettings;
    let deployed: Deployed;
    try {
      [current, deployed] = await Promise.all([host.keeper.read(), host.deployed()]);
    } catch {
      return codes.unavailable;
    }
    if (current.version !== version) return "conflict";
    const before = new Map(current.settings.workflows.map(workflow => [workflow.id, workflow]));
    const changed = ({ id, index }: BrokenWorkflow) => !isDeepStrictEqual(before.get(id), settings.workflows[index]);
    const refused =
      host.connections.refusal(current.settings.connections, settings.connections, deployed) ??
      workflowTriggers(settings.workflows, deployed.tasks).broken.find(changed)?.problem.message;
    if (refused !== undefined) return { refused };
    const written = await host.keeper.replace(version, settings).catch(() => null);
    if (written === null) return codes.unavailable;
    if (!written) return "conflict";
    ({ workflows, connections } = written.settings);
    apply(deployed);
    return { stored: written };
  }
  return {
    queue,
    apply,
    write: (version: number, settings: Settings) => queue.run(() => write(version, settings)),
    /** What the server cannot run now, by path, code and rule, which quote no value. */
    problems: () => [
      ...broken.map(({ problem }) => ({ path: problem.path, code: problem.code, message: problem.message })),
      ...host.connections.problems(),
    ],
    /** The number of enabled workflows, broken ones included. */
    count: () => workflows.filter(workflow => workflow.enabled === true).length,
    /** The first enabled workflow that runs now and that `deployed` would break, with the rule it would break. */
    breaks: (deployed: Deployed) => {
      const now = new Set(broken.map(({ id }) => id));
      return workflowTriggers(workflows, deployed.tasks).broken.find(({ id }) => !now.has(id));
    },
  };
}

export type WorkflowGate = ReturnType<typeof workflowGate>;
