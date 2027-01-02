import { RecordRefusal } from "../../../durable/refusal.js";
import type { Queryable } from "../../../store/queryable.js";
import { presentSets } from "../../../store/saved/labels/store.js";
import { knownIds, settingsRow, type SettingsRow } from "../../../store/saved/operations/live.js";
import type { OperationCommand } from "../command/accept.js";
import type { OperationChange } from "../command/request.js";
import { type AppliedChanges, applyChanges, type KnownState } from "../settings/apply.js";
import { decodeSettings, encodeSettings, type SavedSettings, type SettingsBytes } from "../settings/form.js";
import { type SettingsFault, settingsFaults } from "../settings/rules.js";
import { secretFaults } from "../settings/secrets.js";

import type { Rejection } from "./rejection.js";

/** The settings that are live and what the command makes of them, whatever the tasks are. */
export interface Comparison {
  readonly before: SavedSettings;
  readonly applied: AppliedChanges;
  /** Those that are live, as they are stored, where they stay the same. */
  readonly stored: SettingsBytes;
  /** Whether the settings are others, and not only the value of a secret. */
  readonly isOther: boolean;
}

type Compared = Comparison | { readonly rejections: readonly Rejection[] };

const rejected = (...rejections: Rejection[]) => ({ rejections });

const idsIn = (changes: readonly OperationChange[]) =>
  changes.flatMap(change => {
    const id =
      "automationId" in change ? change.automationId : "connectionId" in change ? change.connectionId : undefined;
    return id === undefined ? [] : [id];
  });

/**
 * A fault with what it can be about, as text. Whether an automation is on or what a connection grants is no part of
 * that.
 */
function withSubjects({ automations, connections, providers }: SavedSettings, faults: readonly SettingsFault[]) {
  const subjects: Record<SettingsFault["kind"], ReadonlyMap<string, unknown>> = {
    automation: new Map(automations.map(({ id, name, setId }) => [id, [name, setId]])),
    connection: new Map(connections.map(({ id, name, driver, address, auth }) => [id, [name, driver, address, auth]])),
    provider: new Map(providers.map(provider => [provider.id, provider])),
  };
  return faults.map(fault => ({ fault, text: JSON.stringify([fault, subjects[fault.kind].get(fault.id)]) }));
}

/** What is wrong with the settings after the changes, but for what was so before and is left alone by them. */
async function faultsOf(
  before: SavedSettings,
  applied: AppliedChanges,
  sets: ReadonlySet<string>,
): Promise<Rejection[]> {
  const found = await settingsFaults(applied.settings, sets);
  const earlier = found.length > 0 ? await settingsFaults(before, sets) : [];
  const known = new Set(withSubjects(before, earlier).map(({ text }) => text));
  const added = withSubjects(applied.settings, found).flatMap(({ fault, text }) => (known.has(text) ? [] : [fault]));
  const ofSecrets = secretFaults(before, applied).map(({ code, name }): Rejection => ({
    ...{ code, kind: "secret", id: name },
  }));
  return [...added, ...ofSecrets];
}

async function changed(live: SettingsRow, command: OperationCommand, known: KnownState): Promise<Compared> {
  const before = decodeSettings(live);
  const applied = applyChanges(before, command, known);
  if ("faults" in applied) {
    return rejected(...applied.faults);
  }
  const faults = await faultsOf(before, applied, known.sets);
  if (faults.length > 0) {
    return rejected(...faults);
  }
  const proposed = encodeSettings(applied.settings);
  const isOther = proposed.digest !== encodeSettings(before).digest;
  return isOther || applied.set.size > 0 || applied.deleted.length > 0
    ? { before, applied, stored: isOther ? proposed : live, isOther }
    : rejected({ code: "nothing_changed" });
}

/** Make the changes of the command to the settings of this ID, without a word to anyone of what they come to. */
export async function compare(
  reads: Queryable,
  command: OperationCommand,
  { settingsId, held }: { readonly settingsId: string; readonly held: Iterable<string> },
): Promise<Compared> {
  const live = await settingsRow(reads, settingsId);
  const { automations, connections } = await knownIds(reads, idsIn(command.request.changes));
  const sets = new Set((await presentSets(reads)).map(({ setId }) => setId));
  const known = { held: new Set(held), automationIds: automations, connectionIds: connections, sets };
  try {
    return await changed(live, command, known);
  } catch (error) {
    if (error instanceof RecordRefusal) {
      return rejected({ code: "settings_too_large" });
    }
    throw error;
  }
}
