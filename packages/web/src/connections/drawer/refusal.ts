import type { ApiError } from "../../api/client.js";
import { refusedText } from "../../workflows/actions.js";

import type { FormErrors, FormField } from "./form.js";
import { answeredText, secretRefusal } from "./secret-why.js";

const fields: Readonly<Record<string, FormField>> = { url: "url", baseUrl: "url", "auth/header": "header" };

/** The field a refusal's message names by its JSON path under the connection `name`: the URL, the header, the secret. */
export function refusedField(message: string, name: string): FormField | undefined {
  const path = /\/settings\/connections\/([^\s/]+)((?:\/[^\s/]+)*)/.exec(message);
  if (path?.[1] !== name) {
    return undefined;
  }
  const rest = (path[2] ?? "").replace(/^\//, "").replace(/\.$/, "");
  if (rest === "auth/secret") {
    return "secret";
  }
  return Object.hasOwn(fields, rest) ? fields[rest] : undefined;
}

/** Why an entry was not written: under a field, or by the buttons. */
export type EntryRefusal = { readonly errors: FormErrors } | { readonly refused: string };

/**
 * What a refused write says: a refusal of the secrets it carried under Secret in the page's own words, a `400 invalid`,
 * the server's own refusal that names a path and a rule and quotes no value, under the field its path names, else by
 * the buttons; any other answer by its status and code alone.
 */
export function refusal(error: ApiError, name: string): EntryRefusal {
  const why = secretRefusal(error);
  if (why !== undefined) {
    return { errors: { secret: why } };
  }
  if (error.status !== 400 || error.code !== "invalid") {
    return { refused: answeredText(error) };
  }
  const field = refusedField(error.message, name);
  return field === undefined
    ? { refused: refusedText(error.message) }
    : { errors: { [field]: refusedText(error.message) } };
}
