import type { Files } from "./overlay.js";
import type { RunEvent } from "./trace.js";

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

async function answer<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body as T;
  const { code = "internal", message, error } = (body ?? {}) as { code?: string; message?: string; error?: unknown };
  throw new ApiError(response.status, code, message, typeof error === "string" ? error : undefined);
}

/** `GET` a path of the API on the page's origin; a read with no whole answer in 30 seconds fails like any other. */
export async function get<T>(path: string): Promise<T> {
  return answer<T>(await fetch(path, { signal: AbortSignal.timeout(30_000) }));
}

/** `POST` JSON to a path of the API. */
export async function post<T>(path: string, body: unknown): Promise<T> {
  const headers = { "Content-Type": "application/json" };
  return answer<T>(await fetch(path, { method: "POST", headers, body: JSON.stringify(body) }));
}

/** `PUT` JSON to a path of the API. */
export async function put<T>(path: string, body: unknown): Promise<T> {
  const headers = { "Content-Type": "application/json" };
  return answer<T>(await fetch(path, { method: "PUT", headers, body: JSON.stringify(body) }));
}

/** A failure as one line of text: the API's code and message, or the error's own message. */
export function describe(error: unknown) {
  if (error instanceof ApiError) return error.message === error.code ? error.code : error.code + ": " + error.message;
  return error instanceof Error ? error.message : String(error);
}

/** A path of the API with each segment of a name escaped, so that a name cannot reach another route. */
export function named(prefix: string, name: string) {
  return prefix + name.split("/").map(encodeURIComponent).join("/");
}

/** The path of a run, its ID escaped as one segment, as the server names it. */
export const runPath = (runId: string) => "/runs/" + encodeURIComponent(runId);
