import type { Deployed } from "../connections/problems.js";
import type { Notifier } from "../runs/failure-notifier.js";
import { oneAtATime } from "../server/one-at-a-time.js";
import type { SecretKeeper } from "../secrets/keeper.js";
import type { Settings } from "../settings/document.js";
import type { SettingsKeeper, StoredSettings } from "../settings/keeper.js";
import type { SettingsParts } from "../settings/parts.js";
import { settingsWrite } from "../settings/write.js";
import type { LogEntry } from "../triggers/run.js";
import type { ServerTrigger } from "../triggers/server-trigger.js";

import { type BrokenWorkflow, workflowTriggers } from "./check.js";

export interface WorkflowHost {
  readonly keeper: SettingsKeeper;
  /** The tasks and mounts the server runs now, which a settings write is checked against. */
  readonly deployed: () => Promise<Deployed>;
  /** What keeps the runs on the stored connections, and the server on its stored server settings. */
  readonly parts: SettingsParts;
  /** Where a settings write sets the secrets it carries, or undefined when the server keeps none. */
  readonly secrets?: Pick<NonNullable<SecretKeeper["store"]>, "set"> | undefined;
  readonly log: (entry: LogEntry) => void;
  readonly notifier: Notifier;
  /** Make the scheduler run these triggers in place of the ones it runs, with `idle` those it can tick on request. */
  readonly run: (triggers: readonly ServerTrigger[], idle: readonly ServerTrigger[]) => void;
}

/** Log the workspace's files as broken when they have just stopped loading. */
function reportWorkspace(host: WorkflowHost, deployed: Deployed, workspace: Deployed["problem"]) {
  const { code, message } = deployed.problem ?? {};
  if (code && message && !workspace) {
    host.log({ level: "error", msg: "workspace broken", code, message });
  }
}

/** Log and notify each workflow of `broken` that was not broken `before`. */
function reportBroken(host: WorkflowHost, broken: readonly BrokenWorkflow[], before: readonly BrokenWorkflow[]) {
  const was = new Set(before.map(({ id }) => id));
  for (const { id, name, problem } of broken) {
    if (was.has(id)) {
      continue;
    }
    host.log({ level: "error", msg: "workflow broken", workflow: id, name, code: problem.code });
    host.notifier.send({ event: "workflow broken", workflow: id, name, code: problem.code });
  }
}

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
    reportWorkspace(host, deployed, workspace);
    workspace = deployed.problem;
    host.parts.apply(kept, deployed);
    const checked = workflowTriggers(kept.workflows, deployed.tasks);
    reportBroken(host, checked.broken, broken);
    broken = checked.broken;
    host.run(checked.triggers, checked.idle);
  }
  return {
    queue,
    apply,
    /**
     * Store `settings` over `version`, setting `secrets`, and run on it, as `settingsWrite` decides, after the writes
     * queued before it.
     */
    write: (version: number, settings: Settings, secrets: ReadonlyMap<string, string>) =>
      queue.run(() =>
        settingsWrite(host, { version, settings, secrets }, (deployed, written) => {
          if (written) {
            kept = written.settings;
          }
          apply(deployed);
        }),
      ),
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
