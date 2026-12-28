import { codes } from "@quasit/core";

import type { Deployed } from "../connections/problems.js";
import { type BrokenWorkflow, sameAction, workflowTriggers } from "../workflows/check.js";
import type { WorkflowHost } from "../workflows/gate.js";

import type { Settings } from "./document.js";
import type { StoredSettings } from "./keeper.js";
import type { SettingsParts } from "./parts.js";

/**
 * What a settings write did: stored the document, or refused it with a rule, a conflict, secrets to set on a server
 * that keeps none, or an unavailable store.
 */
export type Written =
  { stored: StoredSettings } | { refused: string } | "conflict" | "secrets_off" | typeof codes.unavailable;

/** Set each of `secrets` through `store`, one after another. */
async function setEach(store: WorkflowHost["secrets"], secrets: ReadonlyMap<string, string>) {
  for (const [name, value] of secrets) {
    await store?.set(name, value);
  }
}

/** A settings write: the document to store over `version`, and the secrets to set with it. */
export interface SettingsChange {
  readonly version: number;
  readonly settings: Settings;
  readonly secrets: ReadonlyMap<string, string>;
}

/** The rule the other parts, or an enabled workflow that is new or does other than the stored one, would break. */
function refusalOf(parts: SettingsParts, current: StoredSettings, deployed: Deployed, change: SettingsChange) {
  const { settings, secrets } = change;
  const before = new Map(current.settings.workflows.map(workflow => [workflow.id, workflow]));
  const changed = ({ id, index }: BrokenWorkflow) => !sameAction(before.get(id), settings.workflows[index]);
  return (
    parts.refusal(current.settings, settings, deployed, secrets) ??
    workflowTriggers(settings.workflows, deployed.tasks).broken.find(changed)?.problem.message
  );
}

/**
 * Store `settings` over `version`, unless its other parts refuse it or an enabled workflow that is new, or does other
 * than the stored one with its ID, breaks a rule: one that comes back broken and doing the same, though renamed or
 * filed elsewhere, is stored. `secrets` are set with it, after the version and the rules are checked, with each counted
 * as held by the check, and before the document is stored, so the connections built on it send them. `ran` runs on
 * what was stored over the tasks read, and on a refusal over them alone, so the refusal and `problems` agree. Runs
 * inside the queue of settings writes.
 */
export async function settingsWrite(
  host: Pick<WorkflowHost, "keeper" | "deployed" | "parts" | "secrets">,
  change: SettingsChange,
  ran: (deployed: Deployed, stored?: StoredSettings) => void,
): Promise<Written> {
  const { version, settings, secrets } = change;
  if (secrets.size > 0 && !host.secrets) {
    return "secrets_off";
  }
  const read = await Promise.all([host.keeper.read(), host.deployed()]).catch(() => undefined);
  if (read === undefined) {
    return codes.unavailable;
  }
  const [current, deployed] = read;
  if (current.version !== version) {
    return "conflict";
  }
  const refused = refusalOf(host.parts, current, deployed, change);
  if (refused !== undefined) {
    ran(deployed);
    return { refused };
  }
  // ponytail: two stores, no shared transaction, so secrets set before a store that fails stay set, and the
  // connections are built with them. One transaction over both when a deployment needs it.
  const set = await setEach(host.secrets, secrets)
    .then(() => true)
    .catch(() => false);
  const written = set ? await host.keeper.replace(version, settings).catch(() => null) : null;
  if (written === null) {
    if (secrets.size > 0) {
      ran(deployed);
    }
    return codes.unavailable;
  }
  if (!written) {
    return "conflict";
  }
  ran(deployed, written);
  return { stored: written };
}
