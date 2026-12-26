import { isDeepStrictEqual } from "node:util";

import { codes, type TaskRevision } from "@quasit/core";

import type { Notifier } from "./failure-notifier.js";
import { oneAtATime } from "./one-at-a-time.js";
import type { Settings } from "./settings-document.js";
import type { SettingsKeeper, StoredSettings } from "./settings-keeper.js";
import type { LogEntry } from "./trigger-run.js";
import type { ServerTrigger } from "./triggers.js";
import { type BrokenWorkflow, workflowTriggers } from "./workflow-check.js";

type Tasks = ReadonlyMap<string, TaskRevision>;

export interface WorkflowHost {
  readonly keeper: SettingsKeeper;
  /** The tasks the server runs now, which a settings write is checked against. */
  readonly tasks: () => Promise<Tasks>;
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
 * Keep the scheduler on the enabled workflows of the stored settings, `stored` at start-up. A workflow that breaks a
 * rule over the tasks it runs over is broken: it starts nothing, and is logged and notified once when it becomes so.
 * Settings writes, and the pulls that share `queue`, run one at a time, so neither checks against a state the other is
 * about to change.
 */
export function workflowGate(host: WorkflowHost, stored: StoredSettings) {
  const queue = oneAtATime();
  let { workflows } = stored.settings;
  let broken: readonly BrokenWorkflow[] = [];
  /** Work out again which workflows are broken over `tasks`, report each that has just become so, and run the rest. */
  function apply(tasks: Tasks) {
    const checked = workflowTriggers(workflows, tasks);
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
   * Store `settings` over `version` and run its workflows, unless an enabled workflow that is new, or differs from the
   * stored one with its ID, breaks a rule: a workflow that was broken and comes back unchanged is stored as it is.
   */
  async function write(version: number, settings: Settings): Promise<Written> {
    if (host.restarting()) return codes.closed;
    let current: StoredSettings;
    let tasks: Tasks;
    try {
      [current, tasks] = await Promise.all([host.keeper.read(), host.tasks()]);
    } catch {
      return codes.unavailable;
    }
    if (current.version !== version) return "conflict";
    const before = new Map(current.settings.workflows.map(workflow => [workflow.id, workflow]));
    const changed = ({ id, index }: BrokenWorkflow) => !isDeepStrictEqual(before.get(id), settings.workflows[index]);
    const refused = workflowTriggers(settings.workflows, tasks).broken.find(changed);
    if (refused) return { refused: refused.problem.message };
    const written = await host.keeper.replace(version, settings).catch(() => null);
    if (written === null) return codes.unavailable;
    if (!written) return "conflict";
    workflows = written.settings.workflows;
    apply(tasks);
    return { stored: written };
  }
  return {
    queue,
    apply,
    write: (version: number, settings: Settings) => queue.run(() => write(version, settings)),
    /** What the server cannot run now, by path, code and rule, which quote no value. */
    problems: () => broken.map(({ problem }) => ({ path: problem.path, code: problem.code, message: problem.message })),
    /** The number of enabled workflows, broken ones included. */
    count: () => workflows.filter(workflow => workflow.enabled === true).length,
    /** The first enabled workflow that runs now and that `tasks` would break, with the rule it would break. */
    breaks: (tasks: Tasks) => {
      const now = new Set(broken.map(({ id }) => id));
      return workflowTriggers(workflows, tasks).broken.find(({ id }) => !now.has(id));
    },
  };
}

export type WorkflowGate = ReturnType<typeof workflowGate>;
