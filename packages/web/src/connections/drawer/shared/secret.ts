import type { LiveSettings } from "@quasit/api/internal";

import type { FieldErrors } from "./field.js";

/** As whom and where a secret is sent. */
interface SecretUse {
  readonly id: string;
  readonly address: string;
  readonly auth: { readonly secret: string; readonly account: string | null } | null;
}

/** What sends a secret, if it has one, and what it is called at the start of a sentence. */
export interface SecretUser extends SecretUse {
  readonly title: string;
}

type Connection = LiveSettings["connections"][number];

export const connectionUser = ({ connectionId: id, name, address, auth }: Connection): SecretUser => ({
  ...{ id, title: "Connection " + name, address, auth },
});

export const secretUsers = ({ connections }: Pick<LiveSettings, "connections">) => connections.map(connectionUser);

/** Why a new secret cannot be kept under this name, as something else sends one of that name. */
export function takenError(secret: string, others: readonly SecretUser[]) {
  const other = others.find(({ auth }) => auth?.secret === secret);
  return other && other.title + " already uses a secret named " + secret + ".";
}

/** Why an address is refused. The server tells of one that is not plain only that the whole entry is not valid. */
export function addressError(text: string) {
  const url = URL.parse(text);
  if (!url) {
    return "Enter a URL.";
  }
  const isPlain = /^https?:$/.test(url.protocol) && !url.username && !url.password && !/[?#]/.test(text);
  return isPlain ? undefined : "Enter an http or https URL without a user, a query or a fragment.";
}

/** Nothing for a text that is no URL yet. */
const placeOf = ({ address }: SecretUse) => URL.parse(address)?.origin;

const movedText = "Type the secret again: it was given for another scheme, host or port.";

interface Kept {
  /** What sends it, as it was opened and as the form makes it. */
  readonly was: SecretUse;
  readonly made: SecretUse;
  readonly users: readonly SecretUse[];
}

/** Whether both send the same secret for one account to one place. */
const isSameUse = (one: SecretUse, other: SecretUse) =>
  one.auth?.secret === other.auth?.secret &&
  one.auth?.account === other.auth?.account &&
  placeOf(one) === placeOf(other);

/**
 * Why the secret that `was` has cannot be kept: for its account it was never sent to where the form leads, and the
 * server takes that only with the secret.
 */
export function movedError({ was, made, users }: Kept) {
  if (!was.auth || placeOf(made) === undefined) {
    return undefined;
  }
  const use = { ...made, auth: was.auth };
  return [was, ...users].some(one => isSameUse(one, use)) ? undefined : movedText;
}

/** The errors with why the secret has to be typed again at its field, for as long as that is so and no longer. */
export function withMoved({ secret: refused, ...others }: FieldErrors, moved: string | undefined): FieldErrors {
  const secret = moved ?? (refused === movedText ? undefined : refused);
  return secret === undefined ? others : { ...others, secret };
}
