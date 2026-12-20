import type { Json } from "@quasit/core";

import { fields, text } from "./fields.js";

export interface Credential {
  readonly header: string;
  readonly secret: string;
}

function secret(env: Readonly<Record<string, string | undefined>>, variable: string, connection: string) {
  const value = Object.hasOwn(env, variable) ? env[variable] : undefined;
  const subject = `Environment variable ${variable} for connection ${connection}`;
  if (typeof value !== "string" || !value) throw new Error(subject + " is missing or empty");
  // A header value that fetch rejects would be quoted in its error, so check it here without echoing it.
  if (!/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value))
    throw new Error(subject + " is not a valid header value");
  return value;
}

export function credential(value: Json, env: Readonly<Record<string, string | undefined>>, name: string, path: string) {
  const auth = fields(value, path, ["header", "secret"]);
  const header = text(auth.header, path + "/header");
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header) || header.toLowerCase() === "content-type")
    throw new Error("Invalid header name at " + path + "/header");
  const variable = text(auth.secret, path + "/secret");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable))
    throw new Error("Invalid environment variable name at " + path + "/secret");
  return { header, secret: secret(env, variable, name) } satisfies Credential;
}
