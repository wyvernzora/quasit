import { compileSchema, type HostTool, type JsonObject } from "@quasit/core";

import { readResponse } from "./read-response.js";
import { requestContract } from "./request-contract.js";
import { requestUrl } from "./request-url.js";

/** Matches the engine's default byte budget for one run. */
const maxResponseBytes = 1048576;

export interface Credential {
  readonly header: string;
  readonly secret: string;
}

interface RequestInput {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/**
 * Errors never carry the cause, which could quote the request. Redirects are returned so the
 * credential never follows one, and the task cannot set any header.
 */
export function requestTool(connection: string, base: URL, auth: Credential | undefined): HostTool {
  const contract = requestContract(connection);
  const valid = compileSchema(contract.input, "/input");
  async function execute(input: JsonObject, signal: AbortSignal) {
    if (!valid(input)) throw new Error("Invalid request for " + contract.name);
    const { method, path, query, body } = input as unknown as RequestInput;
    const url = requestUrl(base, path, query);
    if (body !== undefined && (method === "GET" || method === "HEAD")) throw new Error(method + " takes no body");
    const headers: Record<string, string> = auth ? { [auth.header]: auth.secret } : {};
    if (body !== undefined) headers["content-type"] = "application/json";
    const payload = body === undefined ? {} : { body: JSON.stringify(body) };
    let response: Response;
    try {
      response = await fetch(url, { method, headers, redirect: "manual", signal, ...payload });
    } catch {
      throw new Error("Request failed for " + contract.name);
    }
    let result;
    try {
      result = await readResponse(response, maxResponseBytes);
    } catch {
      throw new Error("Response failed for " + contract.name);
    }
    if (!result) throw new Error(`Response body exceeded ${String(maxResponseBytes)} bytes for ${contract.name}`);
    return result as JsonObject;
  }
  return { contract, driver: "http", execute };
}
