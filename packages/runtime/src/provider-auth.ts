import { ModelsError } from "@earendil-works/pi-ai";

/** Pi can flatten credential resolution errors into a failed assistant message before dispatch. */
export function isProviderAuthFailure(error: unknown): boolean {
  if (error instanceof ModelsError) return error.code === "auth" || error.code === "oauth";
  const message = error instanceof Error ? error.message : error;
  if (typeof message !== "string") return false;
  return (
    /^(?:401\b|Authentication failed for |No API key |Provider is not configured:|OAuth (?:refresh|auth derivation) failed|OAuth refresh returned a token|API key auth failed)/i.test(
      message,
    ) || /\b(?:invalid_api_key|invalid_grant|authentication_error|token_expired)\b/i.test(message)
  );
}
