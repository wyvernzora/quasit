import type { Json, JsonObject } from "@quasit/core";

export function object(value: Json | undefined, path: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object at " + path);
  return value;
}

export function fields(value: Json | undefined, path: string, allowed: string[]) {
  const data = object(value, path);
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) throw new Error("Unknown field " + path + "/" + key);
  }
  return data;
}

export function text(value: Json | undefined, path: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Expected nonempty text at " + path);
  return value;
}
