import type { Contract } from "@quasit/core";

// TRACE is absent because a server answers it by echoing the request, credential included.
const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

const query = {
  type: "object",
  additionalProperties: { type: "string" },
  description: "Query parameters. The path cannot carry a query.",
};

const input = {
  type: "object",
  properties: {
    method: { type: "string", enum: methods },
    path: {
      type: "string",
      pattern: "^/",
      maxLength: 2048,
      description: "Starts with / and is resolved under the base URL. Percent-encode reserved characters.",
    },
    query,
    body: { description: "Any JSON value, sent as application/json. GET and HEAD take no body." },
  },
  required: ["method", "path"],
  additionalProperties: false,
};

const output = {
  type: "object",
  properties: {
    status: { type: "integer", minimum: 100, maximum: 599 },
    json: { description: "The parsed body when the response declares a JSON media type and parses as JSON." },
    text: { type: "string", description: "Otherwise the body decoded as UTF-8, empty when there is none." },
  },
  required: ["status"],
  additionalProperties: false,
  minProperties: 2,
  maxProperties: 2,
};

/** Authored here, so it uses the strict schema tier. */
export function requestContract(connection: string): Contract {
  return {
    name: connection + "/request",
    description:
      `Send one HTTP request to ${connection}. The host adds credentials. ` +
      "Any status is a result, and redirects are returned rather than followed.",
    input,
    output,
  };
}
