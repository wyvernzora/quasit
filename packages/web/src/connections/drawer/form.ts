import type { LiveSettings, SettingsChangeRequest } from "@quasit/api/internal";

import type { LiveConnection } from "../entries.js";

import { errorsOf } from "./shared/field.js";
import { addressError, connectionUser, movedError, type SecretUser, secretUsers, takenError } from "./shared/secret.js";

/** The drawer's form. The secret typed is kept in it until it is saved or the drawer is left, and nowhere else. */
export interface ConnectionForm {
  readonly kind: "mcp" | "http";
  readonly name: string;
  readonly url: string;
  readonly secret: string;
  readonly header: string;
  /** Whose account the secret is of. */
  readonly account: string;
}

/** The fields of the form that can be at fault, in their order. */
export const formFields = ["name", "url", "secret", "header", "account"] as const;

export type FormField = (typeof formFields)[number];

/** A new connection's form: an MCP server with nothing typed, sending its secret as `Authorization`. */
export const emptyForm: ConnectionForm = {
  ...{ kind: "mcp", name: "", url: "", secret: "", header: "Authorization", account: "" },
};

/** The form of a connection as it is, without the secret, which nobody can read. */
export const formOf = ({ driver, name, address, auth }: LiveConnection): ConnectionForm => ({
  ...emptyForm,
  ...{ kind: driver === "http" ? "http" : "mcp", name, url: address },
  ...(auth && { header: auth.header, account: auth.account ?? "" }),
});

const sendsSecret = ({ secret }: ConnectionForm, opened?: LiveConnection) => secret !== "" || Boolean(opened?.auth);

/** A connection as the form makes it, without an ID if it is a new one. */
export type MadeConnection = Omit<LiveConnection, "connectionId"> & Partial<Pick<LiveConnection, "connectionId">>;

/** The connection that the form makes of `opened`, or of none. Its secret is kept under the name that it has or its own. */
export const madeOf = (form: ConnectionForm, opened?: LiveConnection): MadeConnection => ({
  ...{ name: form.name, driver: form.kind, address: form.url, tools: opened?.tools ?? "all" },
  auth: sendsSecret(form, opened)
    ? { header: form.header, secret: opened?.auth?.secret ?? form.name, account: form.account || null }
    : null,
  ...(opened && { connectionId: opened.connectionId }),
});

/** That connection, and the value of its secret if one is typed. */
export function changesOf(form: ConnectionForm, opened?: LiveConnection): SettingsChangeRequest["changes"] {
  const connection = madeOf(form, opened);
  const { secret: value } = form;
  const { auth } = connection;
  return [
    { op: "setConnection", ...connection },
    ...(auth && value ? [{ op: "setSecret" as const, name: auth.secret, account: auth.account, value }] : []),
  ];
}

/** Why a connection's name is refused: empty, or breaking the server's rule. */
function nameError(name: string) {
  if (name === "") {
    return "Enter a name.";
  }
  return /^[A-Za-z0-9_-]+$/.test(name) ? undefined : "Use letters, digits, hyphens and underscores.";
}

/** That of a connection whose account was never known is left out too, as it can only be told with its secret. */
const isAccountLeftOut = ({ account, secret }: ConnectionForm, opened?: LiveConnection) =>
  account === "" && (secret !== "" || Boolean(opened?.auth?.account));

/** Why the secret that `opened` has cannot be kept, if it cannot. */
export const secretMovedError = (form: ConnectionForm, users: readonly SecretUser[], opened?: LiveConnection) =>
  opened && form.secret === ""
    ? movedError({
        ...{ noun: "secret", users, was: connectionUser(opened) },
        made: connectionUser({ ...madeOf(form, opened), connectionId: opened.connectionId }),
      })
    : undefined;

/** What is refused before anything is sent: what is left out, and what the server could not tell of. */
export function formErrors(form: ConnectionForm, now: LiveSettings, opened?: LiveConnection) {
  const users = secretUsers(now);
  const isNewSecret = form.secret !== "" && !opened?.auth;
  const others = isNewSecret ? users.filter(({ id }) => id !== opened?.connectionId) : [];
  const isHeaderLeftOut = sendsSecret(form, opened) && form.header === "";
  return errorsOf({
    name: nameError(form.name) ?? takenError(form.name, others),
    url: addressError(form.url),
    secret: secretMovedError(form, users, opened),
    header: isHeaderLeftOut ? "Enter the header’s name." : undefined,
    account: isAccountLeftOut(form, opened) ? "Enter whose account the secret is of." : undefined,
  });
}
