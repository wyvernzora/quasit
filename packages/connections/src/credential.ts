import type { Json } from "@quasit/core";

import type { SecretProblem, Secrets } from "./connection.js";
import { fields, nonemptyText } from "./fields.js";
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
  const header = headerName(auth.header, path + "/header");
  const secret = secretName(auth.secret, path + "/secret");
  return { header, secret: heldSecret(secrets, secret, name, path + "/secret") } satisfies Credential;
}

function headerName(value: Json | undefined, path: string) {
  const header = nonemptyText(value, path);
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header) || header.toLowerCase() === "content-type") {
    throw new Error("Invalid header name at " + path);
  }
  return header;
}

function secretName(value: Json | undefined, path: string) {
  const secret = nonemptyText(value, path);
  // Named by its path, since a name that breaks the rule may be anything, a pasted value included.
  if (!isSecretName(secret)) {
    throw new Error("Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at " + path);
  }
  return secret;
}

function heldSecret(secrets: Secrets, secret: string, connection: string, path: string) {
  // The host checked the value when it was set, so it is a header value that fetch never quotes in an error.
  const found = secrets(secret);
  if (typeof found === "string") {
    throw new SecretError(found, path, `Secret ${secret} for connection ${connection} ${reasons[found]}`);
  }
  return found.value;
}
