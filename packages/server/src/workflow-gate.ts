import { codes } from "@quasit/core";

import type { Deployed } from "./connection-problems.js";
import type { Notifier } from "./failure-notifier.js";
import { oneAtATime } from "./one-at-a-time.js";
import type { Settings } from "./settings-document.js";
import type { SettingsKeeper, StoredSettings } from "./settings-keeper.js";
import type { SettingsParts } from "./settings-parts.js";
import type { LogEntry } from "./trigger-run.js";
import type { ServerTrigger } from "./triggers.js";
import { type BrokenWorkflow, sameAction, workflowTriggers } from "./workflow-check.js";

export interface WorkflowHost {
  readonly keeper: SettingsKeeper;
  /** The tasks and mounts the server runs now, which a settings write is checked against. */
  readonly deployed: () => Promise<Deployed>;
  /** What keeps the runs on the stored connections, and the server on its stored server settings. */
  readonly parts: SettingsParts;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Make the scheduler run these triggers in place of the ones it runs, with `idle` those it can tick on request. */
  readonly run: (triggers: readonly ServerTrigger[], idle: readonly ServerTrigger[]) => void;
}

/** What a settings write did: stored the document, or refused it with a rule, a conflict or an unavailable store. */
export type Written = { stored: StoredSettings } | { refused: string } | "conflict" | typeof codes.unavailable;

/**
 * Keep the scheduler on the enabled workflows of the stored settings, `stored` at start-up, and the rest on its other
 * parts. A workflow that breaks a rule over the tasks it runs over is broken: it starts nothing, and is logged
 * and notified once when it becomes so. Files that do not load give no tasks, and are logged once when they stop
 * loading. Settings writes, and the pulls that share `queue`, run one at a time.
 */
export function workflowGate(host: WorkflowHost, stored: StoredSettings) {
  const queue = oneAtATime();
  let kept = stored.settings;
  let broken: readonly BrokenWorkflow[] = [];
  let workspace: Deployed["problem"];
  /** Work out again what is broken over `deployed`, report what has just broken, and run the rest. */
  function apply(deployed: Deployed) {
    const { code, message } = deployed.problem ?? {};
    if (code && message && !workspace) host.log({ level: "error", msg: "workspace broken", code, message });
    workspace = deployed.problem;
    host.parts.apply(kept, deployed);
    const checked = workflowTriggers(kept.workflows, deployed.tasks);
    const before = new Set(broken.map(({ id }) => id));
    for (const { id, name, problem } of checked.broken) {
      if (before.has(id)) continue;
      host.log({ level: "error", msg: "workflow broken", workflow: id, name, code: problem.code });
      host.notifier.send({ event: "workflow broken", workflow: id, name, code: problem.code });
    }
    broken = checked.broken;
    host.run(checked.triggers, checked.idle);
  }
  /**
   * Store `settings` over `version` and run on it, unless its other parts refuse it or an enabled workflow that is new,
   * or does other than the stored one with its ID, breaks a rule: one that comes back broken and doing the same, though
   * renamed or filed elsewhere, is stored. A refused write works out again what is broken over the tasks it read, so
   * the refusal and `problems` agree.
   */
  async function write(version: number, settings: Settings): Promise<Written> {
    const read = await Promise.all([host.keeper.read(), host.deployed()]).catch(() => undefined);
    if (read === undefined) return codes.unavailable;
    const [current, deployed] = read;
    if (current.version !== version) return "conflict";
    const before = new Map(current.settings.workflows.map(workflow => [workflow.id, workflow]));
    const changed = ({ id, index }: BrokenWorkflow) => !sameAction(before.get(id), settings.workflows[index]);
    const refused =
      host.parts.refusal(current.settings, settings, deployed) ??
      workflowTriggers(settings.workflows, deployed.tasks).broken.find(changed)?.problem.message;
    if (refused !== undefined) {
      apply(deployed);
      return { refused };
    }
    const written = await host.keeper.replace(version, settings).catch(() => null);
    if (written === null) return codes.unavailable;
    if (!written) return "conflict";
    kept = written.settings;
    apply(deployed);
    return { stored: written };
  }
  return {
    queue,
    apply,
    write: (version: number, settings: Settings) => queue.run(() => write(version, settings)),
    /** What the server cannot run now, by path, code and rule, which quote no value. */
    problems: () => [
      ...(workspace ? [{ ...workspace }] : []),
      ...broken.map(({ problem }) => ({ path: problem.path, code: problem.code, message: problem.message })),
      ...host.parts.problems(),
    ],
    /** The workflows of the settings the server runs on now, in their order. */
    workflows: () => kept.workflows,
    /** The number of enabled workflows, broken ones included. */
    count: () => kept.workflows.filter(workflow => workflow.enabled === true).length,
    /** The rule that the first enabled workflow that runs now would break over `deployed`, if one would. */
    breaks: (deployed: Deployed) => {
      const now = new Set(broken.map(({ id }) => id));
      const workflow = workflowTriggers(kept.workflows, deployed.tasks).broken.find(({ id }) => !now.has(id));
      return workflow && `Workflow ${workflow.id}: ${workflow.problem.message}`;
    },
  };
}

export type WorkflowGate = ReturnType<typeof workflowGate>;
