import type { Json } from "@quasit/core";

import { fields, text } from "./fields.js";

export interface Credential {
  readonly header: string;
  readonly secret: string;
}

/**
 * A secret that cannot be sent with the environment given: its variable is unset or empty, or holds what is not a valid
 * header value. `path` is the JSON Pointer of the entry's `secret`. The message names the variable and the connection
 * and quotes nothing else, so a host can report it.
 */
export class SecretError extends Error {
  constructor(
    readonly code: "secret_missing" | "secret_invalid",
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

function secret(env: Readonly<Record<string, string | undefined>>, variable: string, connection: string, path: string) {
  const value = Object.hasOwn(env, variable) ? env[variable] : undefined;
  const subject = `Environment variable ${variable} for connection ${connection}`;
  if (typeof value !== "string" || !value)
    throw new SecretError("secret_missing", path, subject + " is missing or empty");
  // A header value that fetch rejects would be quoted in its error, so check it here without echoing it.
  if (!/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value))
    throw new SecretError("secret_invalid", path, subject + " is not a valid header value");
  return value;
}

export function credential(value: Json, env: Readonly<Record<string, string | undefined>>, name: string, path: string) {
  const auth = fields(value, path, ["header", "secret"]);
  const header = text(auth.header, path + "/header");
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header) || header.toLowerCase() === "content-type")
    throw new Error("Invalid header name at " + path + "/header");
  const variable = text(auth.secret, path + "/secret");
  // Whoever writes the entry also chooses where the value goes, so only variables set aside for connections are sent.
  if (!/^QUASIT_SECRET_[A-Za-z0-9_]+$/.test(variable))
    throw new Error(
      "Expected the name of an environment variable that starts with QUASIT_SECRET_ at " + path + "/secret",
    );
  return { header, secret: secret(env, variable, name, path + "/secret") } satisfies Credential;
}
