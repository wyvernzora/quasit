import type { Files } from "../editor/overlay.js";
import type { RunEvent } from "../trace/call-tree.js";

import { deadlineMs } from "./paths.js";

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

export interface FilesAnswer {
  readonly files: Files;
  readonly commit?: string;
  readonly overlays: boolean;
  readonly save: boolean;
}

export interface Diagnostic {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly code: string;
  readonly message: string;
}

export interface CheckAnswer {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly unreachable: readonly string[];
  readonly types: Readonly<Record<string, string>>;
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
 * A refusal, with the code the API answered, the catalog's message when it gave one, and the `error` it named when it
 * gave one, such as the code a failed poll's source answered.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string | undefined,
    readonly error?: string,
  ) {
    super(message ?? code);
  }
}

/**
 * A response's answer. Only a body that is not JSON, such as an empty one, reads as nothing; any other failure to read
 * it, such as the deadline firing while it arrives, fails the request.
 */
async function answer<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  });
  if (response.ok) return body as T;
  const { code = "internal", message, error } = (body ?? {}) as { code?: string; message?: string; error?: unknown };
  throw new ApiError(response.status, code, message, typeof error === "string" ? error : undefined);
}

/** A request to the API on the page's origin, failed when no whole answer comes by its deadline, as a write too. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  return answer<T>(await fetch(path, { ...init, signal: AbortSignal.timeout(deadlineMs) }));
}

/** `GET` a path of the API. */
export const get = <T>(path: string) => request<T>(path);

const headers = { "Content-Type": "application/json" };
const json = (method: string, body: unknown) => ({ method, headers, body: JSON.stringify(body) });

/** `POST` or `PUT` JSON to a path of the API. */
export const post = <T>(path: string, body: unknown) => request<T>(path, json("POST", body));
export const put = <T>(path: string, body: unknown) => request<T>(path, json("PUT", body));

/** Whether a request failed with no answer, at its deadline or cut off: a write that fails so may have applied. */
export const unanswered = (error: unknown) => !(error instanceof ApiError);

/** A failure as one line of text: the API's code and message, or the error's own message. */
export function describe(error: unknown) {
  if (error instanceof ApiError) return error.message === error.code ? error.code : error.code + ": " + error.message;
  return error instanceof Error ? error.message : String(error);
}
