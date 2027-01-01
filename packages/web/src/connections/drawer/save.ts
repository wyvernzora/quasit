import type { LiveSettings } from "@quasit/api/internal";

import { settings } from "../../saved/settings.js";
import { sameJson } from "../../workflow/config/conflict.js";
import { changeEntry } from "../../workflows/change/entry.js";
import { type Fault, faultsOf, placed } from "../../workflows/change/faults.js";
import type { LiveConnection } from "../entries.js";

import { changesOf, type ConnectionForm, type FormErrors, formErrors, type FormField, madeOf } from "./form.js";

/** What came of an attempt to save. */
export interface SaveEnd {
  readonly errors: FormErrors;
  readonly refused?: string;
  readonly isSaved?: true;
  /** Nobody knows whether it was saved, and its user asks no more. */
  readonly isGivenUp?: true;
  /** The connection changed on the server since the form was opened: what it is there, or nothing once it is gone. */
  readonly conflict?: { readonly stored: LiveConnection | undefined };
}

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

/**
 * Save the form over the connection as it was opened, or as a new one, with the secret typed in the same request. What
 * an earlier attempt or somebody else made of it that is just what the form makes is no conflict. The command is of
 * `action`, another one for each form that is opened.
 */
export async function saveConnection(
  form: ConnectionForm,
  opened?: LiveConnection,
  action = "connection",
): Promise<SaveEnd> {
  let errors: FormErrors = {};
  const settled = await changeEntry(action, now => {
    errors = formErrors(form, now, opened);
    const stored = storedOf(now, opened);
    const isAsSeen = sameJson(stored, opened) || sameJson(stored, madeOf(form, opened));
    return isAsSeen && Object.keys(errors).length === 0
      ? { intent: "configure", changes: changesOf(form, opened) }
      : undefined;
  });
  if (settled?.state === "conflict") {
    const isOfForm = Object.keys(errors).length > 0;
    return isOfForm ? { errors } : { errors, conflict: { stored: storedOf(settings.snapshot().value, opened) } };
  }
  if (settled?.state === "refused") {
    return placed(faultsOf(settled.error), fieldOf);
  }
  return { errors: {}, ...(settled ? { isSaved: true } : { isGivenUp: true }) };
}
