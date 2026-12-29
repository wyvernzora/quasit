import type { Sender } from "@quasit/api";

import type { RunEvent } from "../trace/call-tree.js";

/** A run as `GET /runs` and `GET /runs/<runId>` describe it. */
export interface RunSummary {
  readonly runId: string;
  readonly task: string;
  readonly startedAt: number;
  readonly status: string;
  /** When the run recorded its outcome; a running or interrupted run has none. */
  readonly endedAt?: number;
  readonly commit?: string;
  readonly test?: true;
  readonly overlayDigest?: string;
  /** The workflow that started the run, by its ID and its name when the run started. */
  readonly workflow?: { readonly id: string; readonly name: string };
  /** What started the run: a request, a workflow's trigger, or the server reporting a failure. */
  readonly origin: "request" | "trigger" | "failure";
  /** For a failure report, the run it reports. */
  readonly failedRun?: string;
}

export interface RunAnswer {
  readonly run: RunSummary;
  readonly events: readonly RunEvent[];
  /** The run store reports a partial write at the end of the trace. */
  readonly incompleteTail?: true;
}

/** Task files by their paths from the workspace root, as `GET /files` answers them. */
export type Files = Readonly<Record<string, string>>;

export interface FilesAnswer {
  readonly files: Files;
  readonly commit?: string;
}

export interface Tool {
  readonly name: string;
  readonly kind: string;
  readonly description: string;
  readonly input: unknown;
  readonly output: unknown;
  /** The tool declared that it only reads. */
  readonly readOnly?: true;
}

/**
 * A refusal, with the code the API answered, the catalog's message when it gave one, and what else its body held, such
 * as the code a failed poll's source answered or the paths a publish was refused for.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string | undefined,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message ?? code);
  }
}

/**
 * A response's answer. Only a body that is not JSON, such as an empty one, reads as nothing; any other failure to read
 * it, such as the deadline firing while it arrives, fails the request.
 */
async function answer(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  });
  if (response.ok) {
    return body;
  }
  const { code = "internal", message, ...details } = (body ?? {}) as { code?: string; message?: string };
  throw new ApiError(response.status, code, message, details);
}

/**
 * How long the page waits for an answer: past the 60 seconds the server gives a check or a read of the workspace, its
 * wait in line included. A request that gave up sooner would lose an answer the server was still going to give: a
 * check is stopped, even one that still waits in line, and what a read finds is dropped.
 */
const deadlineMs = 70_000;

const headers = { "Content-Type": "application/json" };

/** The server refuses a `POST` that is not JSON even when it carries no body, and the client gives such a one no type. */
const untyped = ({ method, body }: RequestInit) => method === "POST" && body === undefined;

/**
 * What sends every request of the page, given as `via` to a function of the generated client: to the API on the page's
 * origin, failed when no whole answer comes by its deadline, as a write too.
 */
export const via: Sender = async (path, request) =>
  answer(
    await fetch(path, {
      ...request,
      ...(untyped(request) && { headers }),
      signal: AbortSignal.timeout(deadlineMs),
    }),
  );

/** A request to a path of the API. */
export const request = <T>(path: string, init: RequestInit = {}) => via(path, init) as Promise<T>;

/** `GET` a path of the API. */
export const get = <T>(path: string) => request<T>(path);

const json = (method: string, body: unknown) => ({ method, headers, body: JSON.stringify(body) });

/** `POST` or `PUT` JSON to a path of the API. */
export const post = <T>(path: string, body: unknown) => request<T>(path, json("POST", body));
export const put = <T>(path: string, body: unknown) => request<T>(path, json("PUT", body));

/** Whether a request failed with no answer, at its deadline or cut off: a write that fails so may have applied. */
export const unanswered = (error: unknown) => !(error instanceof ApiError);

/** A failure as one line of text: the API's code and message, or the error's own message. */
export function describe(error: unknown) {
  if (error instanceof ApiError) {
    return error.message === error.code ? error.code : error.code + ": " + error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
