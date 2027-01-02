import type { ReadWorkspaceFiles200Files, Sender } from "@quasit/api";

/** Task files by their paths from the workspace root, as `GET /files` answers them. */
export type Files = ReadWorkspaceFiles200Files;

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

/** How long the page waits for an answer: past the minute that the server can take, so that none is lost. */
const deadlineMs = 70_000;

/**
 * What sends every request of the page, given as `via` to a function of the generated client: to the API on the page's
 * origin, failed when no whole answer comes by its deadline, as a write too, or when the caller's own signal ends it.
 */
export const via: Sender = async (path, request) =>
  answer(
    await fetch(path, {
      ...request,
      signal: AbortSignal.any([AbortSignal.timeout(deadlineMs), ...(request.signal ? [request.signal] : [])]),
    }),
  );

/** Whether a request failed with no answer, at its deadline or cut off: a write that fails so may have applied. */
export const unanswered = (error: unknown) => !(error instanceof ApiError);

/** A failure as one line of text: the API's code and message, or the error's own message. */
export function describe(error: unknown) {
  if (error instanceof ApiError) {
    return error.message === error.code ? error.code : error.code + ": " + error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
