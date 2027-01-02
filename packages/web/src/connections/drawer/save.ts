import type { LiveSettings } from "@quasit/api/internal";

import { settings } from "../../saved/settings.js";
import { sameJson } from "../../automation/config/conflict.js";
import { changeEntry } from "../../automations/change/entry.js";
import type { Fault } from "../../automations/change/faults.js";
import { endOf, type SaveEnd } from "../../automations/change/save-end.js";
import type { LiveConnection } from "../entries.js";

import { changesOf, type ConnectionForm, type FormErrors, formErrors, type FormField, madeOf } from "./form.js";

const fieldOfCode = new Map<string, FormField>([
  ["connection_name_taken", "name"],
  ["secret_name", "name"],
  ["account_contradicted", "account"],
  ["account_mismatch", "account"],
  ["secret_required", "secret"],
  ["secret_value", "secret"],
]);

const fieldOfPart = new Map<string, FormField>([
  ["name", "name"],
  ["address", "url"],
  ["auth/header", "header"],
  ["auth/account", "account"],
]);

const fieldOf = ({ code, pointer }: Fault) =>
  fieldOfCode.get(code) ?? fieldOfPart.get(pointer?.split("/").slice(3).join("/") ?? "");

const storedOf = (now: LiveSettings | undefined, opened: LiveConnection | undefined) =>
  now?.connections.find(({ connectionId }) => connectionId === opened?.connectionId);

/** What came of an attempt to save a connection, with the ID of a new one. */
export interface ConnectionEnd extends SaveEnd<LiveConnection> {
  readonly createdId?: string | undefined;
}

/**
 * Save the form over the connection as it was opened, or as a new one, with the secret typed in the same request. What
 * an earlier attempt or somebody else made of it that is just what the form makes is no conflict. The command is of
 * `action`, another one for each form that is opened.
 */
export async function saveConnection(
  form: ConnectionForm,
  opened?: LiveConnection,
  action = "connection",
): Promise<ConnectionEnd> {
  let errors: FormErrors = {};
  const settled = await changeEntry(action, now => {
    errors = formErrors(form, now, opened);
    const stored = storedOf(now, opened);
    const isAsSeen = sameJson(stored, opened) || sameJson(stored, madeOf(form, opened));
    return isAsSeen && Object.keys(errors).length === 0
      ? { intent: "configure", changes: changesOf(form, opened) }
      : undefined;
  });
  const end = endOf(settled, { errors, stored: () => storedOf(settings.snapshot().value, opened), fieldOf });
  return settled?.state === "completed" ? { ...end, createdId: settled.answer?.result.created[0] ?? undefined } : end;
}
