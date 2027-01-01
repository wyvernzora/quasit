import { compileSchema, ToolError, type HostTool, type JsonObject } from "@quasit/core";
import type { Credential, OutgoingRequest } from "@quasit/connections";

import { readResponse } from "./response.js";
import { requestContract } from "./contract.js";
import { requestUrl } from "./url.js";

/** Matches the engine's default byte budget for one run. */
const maxResponseBytes = 1048576;

interface Answer {
  readonly response: Response;
  /** Call it once the response is all there, or as much of it as is wanted. */
  readonly answered: () => void;
}

type Send = (url: URL, request: OutgoingRequest) => Promise<Answer>;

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
export function requestTool(connection: string, base: URL, auth: Credential | undefined, send: Send): HostTool {
  const contract = requestContract(connection);
  const valid = compileSchema(contract.input, "/input");
  async function execute(input: JsonObject, signal: AbortSignal) {
    if (!valid(input)) {
      throw new Error("Invalid request for " + contract.name);
    }
    const { method, path, query, body } = input as unknown as RequestInput;
    const url = requestUrl(base, path, query);
    const outgoing = outgoingRequest(method, body, auth, signal);
    let answer: Answer;
    try {
      answer = await send(url, outgoing);
    } catch {
      throw new Error("Request failed for " + contract.name);
    }
    let result;
    try {
      result = await readResponse(answer.response, maxResponseBytes);
    } catch {
      throw new Error("Response failed for " + contract.name);
    }
    answer.answered();
    if (!result) {
      throw new ToolError(
        `Response body exceeded ${String(maxResponseBytes)} bytes for ${contract.name}. Request less data.`,
      );
    }
    return result as JsonObject;
  }
  return { contract, driver: "http", execute };
}

function outgoingRequest(
  method: string,
  body: unknown,
  auth: Credential | undefined,
  signal: AbortSignal,
): OutgoingRequest {
  if (body !== undefined && (method === "GET" || method === "HEAD")) {
    throw new ToolError(method + " takes no body. Send its data in the query.");
  }
  const headers = new Headers(auth && { [auth.header]: auth.secret });
  if (body === undefined) {
    return { method, headers, signal };
  }
  headers.set("content-type", "application/json");
  return { method, headers, body: JSON.stringify(body), signal };
}
