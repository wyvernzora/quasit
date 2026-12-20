import type { RunEvent } from "@quasit/core";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown) {
  return value === undefined || typeof value === "string";
}

function outcome(status: unknown) {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

function payload(data: unknown) {
  if (data === undefined) return true;
  if (!record(data)) return false;
  if (data.redacted === true) return !("value" in data) && !("redactedPaths" in data);
  if ("redacted" in data || !("value" in data)) return false;
  const paths = data.redactedPaths;
  return (
    paths === undefined ||
    (Array.isArray(paths) &&
      paths.every((path: unknown) => Array.isArray(path) && path.every(key => typeof key === "string")))
  );
}

function usage(data: unknown) {
  if (data === undefined) return true;
  if (!record(data) || typeof data.complete !== "boolean") return false;
  const counts = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"];
  const breakdowns = ["cacheWrite1h", "reasoning", "imageOutput"];
  if (data.complete && !counts.every(key => key in data)) return false;
  return [...counts, ...breakdowns].every(key => {
    const count = data[key];
    return !(key in data) || (typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
  });
}

function part(data: unknown) {
  if (!record(data)) return false;
  if (data.type === "text") return typeof data.text === "string";
  return (
    data.type === "toolCall" &&
    typeof data.id === "string" &&
    typeof data.name === "string" &&
    record(data.arguments) &&
    (data.malformed === undefined || data.malformed === true)
  );
}

function message(data: unknown) {
  if (!record(data)) return false;
  switch (data.role) {
    case "system":
    case "user":
      return typeof data.text === "string";
    case "assistant":
      return (
        Array.isArray(data.content) &&
        data.content.every(part) &&
        typeof data.stopReason === "string" &&
        usage(data.usage)
      );
    case "tool":
      return (
        typeof data.text === "string" &&
        typeof data.callId === "string" &&
        typeof data.name === "string" &&
        typeof data.isError === "boolean"
      );
    default:
      return false;
  }
}

/** Check the version 1 event envelope and its optional payloads after JSON decoding. */
export function isRunEvent(event: unknown): event is RunEvent {
  if (!record(event) || !Number.isFinite(event.at)) return false;
  if (event.type === "ended") return outcome(event.status) && optionalString(event.error);
  if (typeof event.invocationId !== "string") return false;
  switch (event.type) {
    case "started":
      return (
        typeof event.name === "string" &&
        typeof event.runtime === "string" &&
        typeof event.position === "number" &&
        Number.isSafeInteger(event.position) &&
        event.position >= 0 &&
        optionalString(event.parentId) &&
        optionalString(event.revision) &&
        payload(event.input)
      );
    case "finished":
      return outcome(event.status) && optionalString(event.error) && payload(event.output) && usage(event.usage);
    case "message":
      return message(event.message);
    case "retry":
      return typeof event.reason === "string";
    default:
      return false;
  }
}
