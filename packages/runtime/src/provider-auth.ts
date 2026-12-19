import { ModelsError } from "@earendil-works/pi-ai";

const authCode = /^(?:invalid_api_key|invalid_grant|authentication_error|token_expired)$/i;

function hasAuthCode(value: unknown): boolean {
  if (typeof value === "string") return authCode.test(value);
  if (!value || typeof value !== "object") return false;
  return (
    ("code" in value && typeof value.code === "string" && authCode.test(value.code)) ||
    ("type" in value && typeof value.type === "string" && authCode.test(value.type))
  );
}

/** Pi can flatten credential resolution errors into a failed assistant message before dispatch. */
export function isProviderAuthFailure(error: unknown): boolean {
  if (error instanceof ModelsError) return error.code === "auth" || error.code === "oauth";
  const message = error instanceof Error ? error.message : error;
  if (typeof message !== "string") return false;
  if (/^(?:401\b|Authentication failed for |No API key |Provider is not configured:)/i.test(message)) return true;
  if (/^Credential store (?:read|modify|delete) failed for /i.test(message)) return true;
  if (/^OAuth (?:refresh failed|auth derivation failed|refresh returned a token)/i.test(message)) return true;
  if (/^API key auth (?:check )?failed for /i.test(message)) return true;

  // Pi may prefix the provider body with an HTTP status. Only inspect error
  // codes, since the message can quote an unrelated schema field or tool name.
  const body = message.trim().replace(/^\d{3}:?\s+/, "");
  if (!body.startsWith("{")) return authCode.test(body.split(":", 1)[0] ?? "");
  try {
    const parsed: unknown = JSON.parse(body);
    return (
      hasAuthCode(parsed) ||
      (parsed !== null && typeof parsed === "object" && "error" in parsed && hasAuthCode(parsed.error))
    );
  } catch {
    return false;
  }
}
