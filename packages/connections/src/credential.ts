import type { Json } from "@quasit/core";

import type { SecretProblem, Secrets } from "./connection.js";
import { fields, text } from "./fields.js";
import { isSecretName } from "./secret-rules.js";

export interface Credential {
  readonly header: string;
  readonly secret: string;
}

/** Why each problem leaves a connection without its secret, after the secret's and the connection's names. */
const reasons: Readonly<Record<SecretProblem, string>> = {
  secret_missing: "is not set",
  secret_unreadable: "does not decrypt with the server's key",
  secrets_off: "cannot be read because the secret store is off",
};

/**
 * A secret that the host cannot give now: it holds no value under the name, cannot decrypt it, or keeps no secrets.
 * `path` is the JSON Pointer of the entry's `secret`. The message names the secret and the connection, both of which
 * passed a name rule, and quotes nothing else, so a host can report it.
 */
export class SecretError extends Error {
  constructor(
    readonly code: SecretProblem,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

export function credential(value: Json, secrets: Secrets, name: string, path: string) {
  const auth = fields(value, path, ["header", "secret"]);
  const header = text(auth.header, path + "/header");
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header) || header.toLowerCase() === "content-type")
    throw new Error("Invalid header name at " + path + "/header");
  const secret = text(auth.secret, path + "/secret");
  // Named by its path, since a name that breaks the rule may be anything, a pasted value included.
  if (!isSecretName(secret))
    throw new Error("Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at " + path + "/secret");
  // The host checked the value when it was set, so it is a header value that fetch never quotes in an error.
  const found = secrets(secret);
  if (typeof found === "string")
    throw new SecretError(found, path + "/secret", `Secret ${secret} for connection ${name} ${reasons[found]}`);
  return { header, secret: found.value } satisfies Credential;
}
