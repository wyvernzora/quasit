import { Ajv2020 } from "ajv/dist/2020.js";

import { type ApiDocument, apiDocument, type ApiOperation } from "@quasit/api";
import { wholeDocument } from "@quasit/api/internal";

/** One documented operation: its method in upper case, its path as the document writes it and the operation. */
export interface Documented {
  readonly method: string;
  readonly path: string;
  readonly operation: ApiOperation;
}

const operationsOf = ({ paths }: ApiDocument): Documented[] =>
  Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({ method: method.toUpperCase(), path, operation })),
  );

/** Every operation the API document describes. */
export const documented = operationsOf(apiDocument);

/** Those and the ones that no server serves yet, whose answers are held to the document too. */
const known = operationsOf(wholeDocument);

/** A Hono route path as the document writes it: `:name` and `:name{pattern}` both become `{name}`. */
export function documentPath(path: string) {
  return path.replace(/:(\w+)(\{[^}]*\})?/g, "{$1}");
}

const ajv = new Ajv2020({ strict: true, discriminator: true });
ajv.addVocabulary(["openapi", "info", "security", "tags", "paths", "components", "webhooks"]);
ajv.addSchema(wholeDocument, "api");

const pointer = (...segments: string[]) =>
  "#" + segments.map(segment => "/" + segment.replaceAll("~", "~0").replaceAll("/", "~1")).join("");

/** The number of fixed segments of a path, so a fixed segment is matched before a parameter in its place. */
const fixed = (path: string) => path.split("/").filter(segment => !segment.startsWith("{")).length;

/**
 * Each documented path as a pattern, most fixed segments first. A parameter matches one segment, and the last one of a
 * path the rest of it, as a task's name with its slashes ends `/runs/{runId}/source/{task}`.
 */
const patterns = [...new Set(known.map(({ path }) => path))]
  .sort((a, b) => fixed(b) - fixed(a))
  .map(path => {
    const escaped = path.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    const pattern = escaped.replace(/\{\w+\}$/, "(.+)").replace(/\{\w+\}/g, "([^/]+)");
    return { path, pattern: new RegExp("^" + pattern + "$") };
  });

/** Where in the document the answer of this status sits, following a reference to a shared answer. */
function answerAt(path: string, method: string, status: number) {
  const { operation } = known.find(entry => entry.path === path && entry.method === method) ?? {};
  const answer = operation?.responses[String(status)] as { $ref?: string; content?: object } | undefined;
  if (!operation || !answer) {
    return undefined;
  }
  const shared = answer.$ref?.slice("#/".length).split("/");
  const content = shared
    ? (wholeDocument.components?.[shared[1] ?? ""] as Record<string, { content?: object }>)[shared[2] ?? ""]?.content
    : answer.content;
  const at = shared ?? ["paths", path, method.toLowerCase(), "responses", String(status)];
  return { operationId: operation.operationId, content, at };
}

/**
 * What is wrong with an answer the API gave, against what the document describes for its operation and status: the
 * status must be listed, and a JSON answer must match its schema. An answer of an operation the document does not
 * describe has nothing wrong. `HEAD` is held to its `GET`'s statuses, without a body.
 */
export function answerFault(method: string, url: string, status: number | undefined, text: string) {
  const path = new URL(url, "http://localhost").pathname;
  const asked = method === "HEAD" ? "GET" : method;
  const documentedPath = patterns.find(({ pattern }) => pattern.test(path))?.path;
  if (!documentedPath || !known.some(entry => entry.path === documentedPath && entry.method === asked)) {
    return;
  }
  const answer = answerAt(documentedPath, asked, status ?? 0);
  const name = `${method} ${path} answered ${String(status)}`;
  if (!answer) {
    return `${name}, which its operation does not document`;
  }
  if (method === "HEAD" || !answer.content) {
    return;
  }
  const validate = ajv.getSchema("api" + pointer(...answer.at, "content", "application/json", "schema"));
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return `${name} with a body that is not JSON: ${text}`;
  }
  if (validate?.(json) !== true) {
    return `${name} (${answer.operationId}), not as documented: ${ajv.errorsText(validate?.errors)}\n${text}`;
  }
}

/** The response, after holding it to the document as `answerFault` does. */
export async function heldResponse(method: string, url: string, response: Response) {
  const fault = answerFault(method, url, response.status, await response.clone().text());
  if (fault !== undefined) {
    throw new Error(fault);
  }
  return response;
}
