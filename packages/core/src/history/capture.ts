import type { Json, JsonObject } from "../json.js";

import type { HistoryOptions } from "./options.js";
import type { Payload } from "./trace.js";

export function capturePayload(
  capture: HistoryOptions["capture"],
  name: string,
  direction: "input" | "output",
  data: JsonObject,
): Payload {
  if (!capture || typeof data !== "object" || Array.isArray(data)) {
    return { redacted: true };
  }
  const redactedPaths: string[][] = [];

  function visit(value: Json, path: string[]): Json {
    if (path.length && capture?.({ name, direction, path: [...path] }) !== true) {
      redactedPaths.push(path);
      return null;
    }
    if (Array.isArray(value)) {
      return value.map((item, index) => visit(item, [...path, String(index)]));
    }
    if (value === null || typeof value !== "object") {
      return value;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, [...path, key])]));
  }

  try {
    const value = visit(data, []);
    return redactedPaths.length ? { value, redactedPaths } : { value };
  } catch {
    return { redacted: true };
  }
}

/** A tool's reported error is recorded only when the policy approves the call's whole output, the empty path. */
export function capturesReport(capture: HistoryOptions["capture"], name: string) {
  try {
    return capture?.({ name, direction: "output", path: [] }) === true;
  } catch {
    return false;
  }
}
