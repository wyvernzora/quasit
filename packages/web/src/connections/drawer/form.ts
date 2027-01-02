import type { LiveSettings, SettingsChangeRequest } from "@quasit/api/internal";

import { type LiveConnection, secretSharers } from "../entries.js";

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

export type FormErrors = Partial<Readonly<Record<FormField, string>>>;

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

/** Why a connection's URL is refused. The server tells of one that is not plain only that the connection is not valid. */
function urlError(text: string) {
  const url = URL.parse(text);
  if (!url) {
    return "Enter a URL.";
  }
  const isPlain = /^https?:$/.test(url.protocol) && !url.username && !url.password && !/[?#]/.test(text);
  return isPlain ? undefined : "Enter an http or https URL without a user, a query or a fragment.";
}

/** Why its secret cannot be kept under the connection's own name, as another one sends a secret of that name. */
function takenError({ name, secret }: ConnectionForm, { connections }: LiveSettings, opened?: LiveConnection) {
  const [other] = secret === "" || opened?.auth ? [] : secretSharers(connections, name, opened?.connectionId);
  return other === undefined ? undefined : "Connection " + other.name + " already uses a secret named " + name + ".";
}

/** That of a connection whose account was never known is left out too, as it can only be told with its secret. */
const isAccountLeftOut = ({ account, secret }: ConnectionForm, opened?: LiveConnection) =>
  account === "" && (secret !== "" || Boolean(opened?.auth?.account));

/** What the field of the secret says for as long as `movedError` does. */
export const movedText = "Type the secret again: it was given for another scheme, host or port.";

const originOf = (address: string) => URL.parse(address)?.origin;

/**
 * Why the secret that `opened` has cannot be kept: for its account it was never sent to where the URL leads, and the
 * server takes that only with the secret. Of a text that is no URL yet nothing is said.
 */
export function movedError(
  { url, secret }: ConnectionForm,
  connections: readonly LiveConnection[],
  opened?: LiveConnection,
) {
  const origin = originOf(url);
  const auth = opened?.auth;
  if (!auth || secret !== "" || origin === undefined) {
    return undefined;
  }
  const isSentThere = ({ address, auth: other }: LiveConnection) =>
    other?.secret === auth.secret && other.account === auth.account && originOf(address) === origin;
  return isSentThere(opened) || connections.some(isSentThere) ? undefined : movedText;
}

/** What is refused before anything is sent: what is left out, and what the server could not tell of. */
export function formErrors(form: ConnectionForm, now: LiveSettings, opened?: LiveConnection): FormErrors {
  const isHeaderLeftOut = sendsSecret(form, opened) && form.header === "";
  const name = nameError(form.name) ?? takenError(form, now, opened);
  const url = urlError(form.url);
  const secret = movedError(form, now.connections, opened);
  return {
    ...(name !== undefined && { name }),
    ...(url !== undefined && { url }),
    ...(secret !== undefined && { secret }),
    ...(isHeaderLeftOut && { header: "Enter the header’s name." }),
    ...(isAccountLeftOut(form, opened) && { account: "Enter whose account the secret is of." }),
  };
}
