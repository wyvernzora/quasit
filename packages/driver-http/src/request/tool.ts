import { compileSchema, ToolError, type HostTool, type JsonObject } from "@quasit/core";
import type { Credential } from "@quasit/connections";

import { readResponse } from "./response.js";
import { requestContract } from "./contract.js";
import { requestUrl } from "./url.js";

/** Matches the engine's default byte budget for one run. */
const maxResponseBytes = 1048576;

interface RequestInput {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/**
 * Errors never carry the cause, which could quote the request. Only a fixed sentence that tells the caller how to
 * fix its request is reported to it. Redirects are returned so the credential never follows one, and the task
 * cannot set any header.
 */
export function requestTool(connection: string, base: URL, auth: Credential | undefined): HostTool {
  const contract = requestContract(connection);
  const valid = compileSchema(contract.input, "/input");
  async function execute(input: JsonObject, signal: AbortSignal) {
    if (!valid(input)) {
      throw new Error("Invalid request for " + contract.name);
    }
    const { method, path, query, body } = input as unknown as RequestInput;
    const url = requestUrl(base, path, query);
    const init = requestInit(method, body, auth, signal);
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch {
      throw new Error("Request failed for " + contract.name);
    }
    let result;
    try {
      result = await readResponse(response, maxResponseBytes);
    } catch {
      throw new Error("Response failed for " + contract.name);
    }
    if (!result) {
      throw new ToolError(
        `Response body exceeded ${String(maxResponseBytes)} bytes for ${contract.name}. Request less data.`,
      );
    }
    return result as JsonObject;
  }
  return { contract, driver: "http", execute };
}

function requestInit(method: string, body: unknown, auth: Credential | undefined, signal: AbortSignal): RequestInit {
  if (body !== undefined && (method === "GET" || method === "HEAD")) {
    throw new ToolError(method + " takes no body. Send its data in the query.");
  }
  const headers: Record<string, string> = auth ? { [auth.header]: auth.secret } : {};
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const payload = body === undefined ? {} : { body: JSON.stringify(body) };
  return { method, headers, redirect: "manual", signal, ...payload };
}
