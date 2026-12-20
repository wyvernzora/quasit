import type { Json, JsonObject } from "@quasit/core";

import type { ConnectionDriver } from "./connection.js";
import { fields, text } from "./fields.js";
import { requestTool, type Credential } from "./request-tool.js";

export function baseUrl(value: Json | undefined, path: string) {
  const href = text(value, path);
  const url = URL.parse(href);
  const plain = url && !url.username && !url.password && !href.includes("?") && !href.includes("#");
  if (!plain || (url.protocol !== "http:" && url.protocol !== "https:"))
    throw new Error("Expected an http or https URL without credentials, query or fragment at " + path);
  return url;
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

/** An HTTP connection publishes one `<name>/request` tool bound to its base URL. It holds no resources. */
export const httpConnection: ConnectionDriver = (name: string, entry: JsonObject, env, path) => {
  const data = fields(entry, path, ["driver", "baseUrl", "auth"]);
  const base = baseUrl(data.baseUrl, path + "/baseUrl");
  const auth = data.auth === undefined ? undefined : credential(data.auth, env, name, path + "/auth");
  const tool = requestTool(name, base, auth);
  return { source: { name, list: () => Promise.resolve([tool]) }, close: () => Promise.resolve() };
};
