import { codes } from "@quasit/core";

import type { Deployed } from "./connection-problems.js";
import type { Settings } from "./settings-document.js";
import type { StoredSettings } from "./settings-keeper.js";
import { type BrokenWorkflow, sameAction, workflowTriggers } from "./workflow-check.js";
import type { WorkflowHost } from "./workflow-gate.js";

/** What a settings write did: stored the document, or refused it with a rule, a conflict or an unavailable store. */
export type Written = { stored: StoredSettings } | { refused: string } | "conflict" | typeof codes.unavailable;

/**
 * Store `settings` over `version`, unless its other parts refuse it or an enabled workflow that is new, or does other
 * than the stored one with its ID, breaks a rule: one that comes back broken and doing the same, though renamed or
 * filed elsewhere, is stored. `ran` runs on what was stored over the tasks read, and on a refusal over them alone, so
 * the refusal and `problems` agree. Runs inside the queue of settings writes.
 */
export async function settingsWrite(
  host: Pick<WorkflowHost, "keeper" | "deployed" | "parts">,
  version: number,
  settings: Settings,
  ran: (deployed: Deployed, stored?: StoredSettings) => void,
): Promise<Written> {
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
    ran(deployed);
    return { refused };
  }
  const written = await host.keeper.replace(version, settings).catch(() => null);
  if (written === null) return codes.unavailable;
  if (!written) return "conflict";
  ran(deployed, written);
  return { stored: written };
}
