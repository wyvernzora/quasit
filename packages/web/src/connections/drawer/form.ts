import { type ConnectionEntry, connectionsOf, connectionUrl, otherUsers } from "../entries.js";
import type { SecretsAnswer } from "../state.js";
import { sharedText } from "../words.js";
import type { Settings } from "../../settings/document.js";

/** The drawer's form: the kind, the name, the URL, the secret typed, never kept past an attempt, and its header. */
export interface ConnectionForm {
  readonly kind: "mcp" | "http";
  readonly name: string;
  readonly url: string;
  readonly secret: string;
  readonly header: string;
}

/** The fields of the form a check or a refusal can name. */
export type FormField = "name" | "url" | "secret" | "header";

export type FormErrors = Partial<Readonly<Record<FormField, string>>>;

/** A new connection's form: an MCP server with nothing typed, sending its secret as `Authorization`. */
export const emptyForm: ConnectionForm = { kind: "mcp", name: "", url: "", secret: "", header: "Authorization" };

/** The form for editing the connection `name`: its entry's kind, URL and header, and no secret. */
export const formOf = (name: string, entry: ConnectionEntry): ConnectionForm => ({
  kind: entry.driver === "http" ? "http" : "mcp",
  name,
  url: connectionUrl(entry),
  secret: "",
  header: entry.auth?.header ?? "Authorization",
});

/**
 * The entry the form writes: the driver and the URL under the key that driver reads, and the header with the secret
 * the server keeps under `secret` when the connection sends one. Removing a secret is not offered, so an entry that
 * named one keeps it.
 */
export function entryOf(form: ConnectionForm, secret: string | undefined): ConnectionEntry {
  const reach = form.kind === "mcp" ? { driver: "mcp", url: form.url } : { driver: "http", baseUrl: form.url };
  return secret === undefined ? reach : { ...reach, auth: { header: form.header, secret } };
}

/** The name the secret of a connection is kept under: the one its entry names, or the connection's own. */
export const secretNameOf = (name: string, entry: ConnectionEntry | undefined) => entry?.auth?.secret ?? name;

/** What the Secret field says while the server keeps no secrets, in the words the server refuses one with. */
export const storeOffText = "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets";

/**
 * What the Secret field shows: disabled while `GET /secrets` says the server keeps no secrets, which `off` then says
 * in the words the server refuses one with, a read not answered yet or failed disabling nothing; and `shared`, the
 * note that names the other connections whose entries name the same secret, from those alone, the store off or not.
 */
export function secretInput(secrets: SecretsAnswer | undefined, others: readonly string[]) {
  const shared = others.length > 0 ? sharedText(others) : undefined;
  return { disabled: secrets?.enabled === false, off: secrets?.enabled === false ? storeOffText : undefined, shared };
}

/** The longest name a secret can have, so the longest a connection that keeps its secret under its own name can have. */
const secretLength = 64;

/**
 * What the browser refuses before the form is written over the document `settings`: an empty name or one that breaks
 * the server's rule, an empty URL, a secret typed without a header, and a secret that would be kept under the
 * connection's own name when that name is too long to name one, or when another connection's entry names a secret of
 * that name, whether or not the server holds it. `editing` is the name of the connection edited.
 */
export function formErrors(
  form: ConnectionForm,
  settings: Settings | undefined,
  editing: string | undefined,
): FormErrors {
  const errors: Partial<Record<FormField, string>> = {};
  const stored = connectionsOf(settings).find(([name]) => name === (editing ?? form.name))?.[1];
  if (form.name === "") {
    errors.name = "Enter a name.";
  } else if (!/^[A-Za-z0-9_-]+$/.test(form.name)) {
    errors.name = "Use letters, digits, hyphens and underscores.";
  }
  if (form.url === "") {
    errors.url = "Enter a URL.";
  }
  if (form.secret === "") {
    return errors;
  }
  if (form.header === "") {
    errors.header = "Enter the header’s name.";
  }
  if ((editing === undefined || stored?.auth === undefined) && errors.name === undefined) {
    const [other] = otherUsers(settings, form.name, form.name);
    if (form.name.length > secretLength) {
      errors.name = "A connection with a secret needs a name of at most 64 characters.";
    } else if (other !== undefined) {
      errors.name = "Connection " + other + " already uses a secret named " + form.name + ".";
    }
  }
  return errors;
}
