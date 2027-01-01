import { ModelsError } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

const authCode = /^(?:invalid_api_key|invalid_grant|authentication_error|token_expired)$/i;

export function hasAuthCode(value: unknown): boolean {
  if (typeof value === "string") {
    return authCode.test(value);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  return (
    ("code" in value && typeof value.code === "string" && authCode.test(value.code)) ||
    ("type" in value && typeof value.type === "string" && authCode.test(value.type))
  );
}

const piAuthMessages = [
  /^(?:401\b|Authentication failed for |No API key |Provider is not configured:)/i,
  /^Credential store (?:read|modify|delete) failed for /i,
  /^OAuth (?:refresh failed|auth derivation failed|refresh returned a token)/i,
  /^API key auth (?:check )?failed for /i,
];

export function authError() {
  return new QuasitError(codes.provider, "Provider authentication failed. Check the provider credentials.");
}

/** Pi can flatten credential resolution errors into a failed assistant message before dispatch. */
export function isProviderAuthFailure(error: unknown): boolean {
  if (error instanceof ModelsError) {
    return error.code === "auth" || error.code === "oauth";
  }
  const message = error instanceof Error ? error.message : error;
  if (typeof message !== "string") {
    return false;
  }
  return piAuthMessages.some(pattern => pattern.test(message)) || isAuthApiError(message);
}

// Pi formats HTTP failures as "Provider API error (status): body" and
// streamed failures as "Error Code code: message". Never search the message.
function isAuthApiError(message: string) {
  const prefix = /^[\w. -]+ API error \((\d{3})\):\s*/i.exec(message);
  if (prefix?.[1] === "401") {
    return true;
  }
  const body = prefix ? message.slice(prefix[0].length) : message.trim().replace(/^\d{3}:?\s+/, "");
  if (!body.startsWith("{")) {
    return authCode.test(body.replace(/^Error Code /i, "").split(":", 1)[0] ?? "");
  }
  return hasAuthJson(body);
}

function hasAuthJson(body: string) {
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
