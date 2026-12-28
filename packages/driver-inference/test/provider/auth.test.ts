import { expect, test } from "vitest";
import { ModelsError } from "@earendil-works/pi-ai";

import { isProviderAuthFailure } from "../../src/provider/auth.js";

test("recognizes typed and flattened Pi errors and provider error envelopes", () => {
  for (const error of [
    new ModelsError("auth", "unavailable"),
    new ModelsError("oauth", "unavailable"),
    new Error("Credential store modify failed for faux: unavailable"),
    "API key auth check failed for provider faux",
    "401 Unauthorized",
    "Azure OpenAI API error (401): Unauthorized",
    "invalid_api_key: unauthorized",
    '400: {"error":"invalid_grant"}',
    '{"error":{"type":"authentication_error","message":"unauthorized"}}',
    '{"code":"token_expired"}',
  ]) {
    expect(isProviderAuthFailure(error)).toBe(true);
  }
});

test("ignores auth-like words in error details and malformed bodies", () => {
  for (const error of [
    new ModelsError("stream", "invalid_api_key"),
    "400 Invalid schema for function 'authentication_error'",
    'OpenAI API error (403): {"code":"permission_denied","message":"token_expired"}',
    "OpenAI API error (403): permission denied",
    '400: {"error":{"code":"invalid_request_error","message":"missing token_expired"}}',
    '{"type":"invalid_request_error","details":{"code":"invalid_api_key"}}',
    '{"error":"invalid_grant"',
    "invalid_grant is not a valid field",
  ]) {
    expect(isProviderAuthFailure(error)).toBe(false);
  }
});
