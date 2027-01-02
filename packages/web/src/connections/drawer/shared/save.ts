import type { LiveSettings, SettingsChangeRequest } from "@quasit/api/internal";

import { settings } from "../../../saved/settings.js";
import { sameJson } from "../../../automation/config/conflict.js";
import { changeEntry, type EntryChanged } from "../../../automations/change/entry.js";
import { type Fault, faultsOf, placed } from "../../../automations/change/faults.js";
import { endOf, type SaveEnd } from "../../../automations/change/save-end.js";

type Fields = Readonly<Record<string, string>>;

/** The field of a fault in what has a secret, where `codes` and `parts` say what else the fields of its form are. */
export function fieldFinder(codes: Fields, parts: Fields) {
  const ofCode = new Map(
    Object.entries({
      ...{ account_contradicted: "account", account_mismatch: "account", secret_required: "secret" },
      ...{ secret_value: "secret", ...codes },
    }),
  );
  const ofPart = new Map(Object.entries({ address: "url", "auth/account": "account", ...parts }));
  return ({ code, pointer }: Fault) => ofCode.get(code) ?? ofPart.get(pointer?.split("/").slice(3).join("/") ?? "");
}

/** What came of an attempt to save, with the ID that the server gave to what is new. */
export interface EntryEnd<Entry> extends SaveEnd<Entry> {
  readonly createdId?: string | undefined;
}

interface Saving<Entry> {
  readonly action: string;
  /** What the form is saved over, if it is not new. */
  readonly opened: Entry | undefined;
  /** What the form makes of it. */
  readonly made: unknown;
  readonly changes: SettingsChangeRequest["changes"];
  readonly storedIn: (now: LiveSettings) => Entry | undefined;
  /** What the page refuses of the form by itself. */
  readonly errorsIn: (now: LiveSettings) => Fields;
  readonly fieldOf: (fault: Fault) => string | undefined;
  /** What codes of the server say that only this form can get. */
  readonly words?: Fields;
}

/**
 * Save an entry of the settings over what it was when it was opened, or as a new one, with the secret typed in the same
 * request. What an earlier attempt or somebody else made of it that is just what the form makes is no conflict.
 */
export async function saveEntry<Entry>(saving: Saving<Entry>): Promise<EntryEnd<Entry>> {
  const { action, opened, made, changes, storedIn, errorsIn } = saving;
  let errors: Fields = {};
  const settled = await changeEntry(action, now => {
    errors = errorsIn(now);
    const stored = storedIn(now);
    const isAsSeen = sameJson(stored, opened) || sameJson(stored, made);
    return isAsSeen && Object.keys(errors).length === 0 ? { intent: "configure", changes } : undefined;
  });
  return endIn(settled, errors, saving);
}

function endIn<Entry>(settled: EntryChanged | undefined, errors: Fields, told: Saving<Entry>): EntryEnd<Entry> {
  const { storedIn, fieldOf, words = {} } = told;
  if (settled?.state === "refused") {
    const faults = faultsOf(settled.error).map(fault => ({ ...fault, text: words[fault.code] ?? fault.text }));
    return placed(faults, fieldOf);
  }
  const { value: now } = settings.snapshot();
  const end = endOf(settled, { errors, stored: () => now && storedIn(now), fieldOf });
  return settled?.state === "completed" ? { ...end, createdId: settled.answer?.result.created[0] ?? undefined } : end;
}
