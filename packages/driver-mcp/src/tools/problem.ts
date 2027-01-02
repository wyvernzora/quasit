import { InsufficientScopeError, SdkError, SdkErrorCode, SdkHttpError } from "@modelcontextprotocol/client";

import type { ListingProblem } from "@quasit/connections";

const refusals = new Set([401, 403]);
/** What is not at this address, or takes no POST there. */
const absences = new Set([404, 405]);
/** The SDK has an error of its own for a 403 that asks for a wider scope. */
const isRefusal = (error: Error) =>
  error instanceof InsufficientScopeError || (error instanceof SdkHttpError && refusals.has(error.status));
const unconnected = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);
const contentErrors = new Set<string>([SdkErrorCode.ClientHttpUnexpectedContent, SdkErrorCode.InvalidResult]);

/** Whether an answer to the handshake was read and is no message of the protocol. */
const isForeign = (error: Error) =>
  (error instanceof SdkHttpError && absences.has(error.status)) ||
  (error instanceof SdkError && contentErrors.has(error.code)) ||
  error instanceof SyntaxError ||
  error.name === "ZodError";

function networkProblem(error: Error): ListingProblem | undefined {
  const code = "code" in error ? error.code : undefined;
  if (error.name === "TimeoutError" || code === "ETIMEDOUT") {
    return "timeout";
  }
  return typeof code === "string" && unconnected.has(code) ? "unreachable" : undefined;
}

/**
 * Why the tools could not be listed, or nothing if that cannot be told for sure. Once the handshake is done the server
 * does speak the protocol: what is absent then is its session, as after a new start.
 */
export function problemOf(error: unknown, isShaken: boolean): ListingProblem | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }
  if (isRefusal(error)) {
    return "refused";
  }
  if (!isShaken && isForeign(error)) {
    return "no_answer";
  }
  return networkProblem(error);
}
