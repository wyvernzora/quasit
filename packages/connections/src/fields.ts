import type { Json, JsonObject } from "@quasit/core";

export function jsonObject(value: Json | undefined, path: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object at " + path);
  }
  return value;
}

export function fields(value: Json | undefined, path: string, allowed: string[]) {
  const data = jsonObject(value, path);
  for (const key of Object.keys(data)) {
    // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
    if (!allowed.includes(key)) {
      throw new Error("Unknown field in " + path);
    }
  }
  return data;
}

export function nonemptyText(value: Json | undefined, path: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Expected nonempty text at " + path);
  }
  return value;
}

export function baseUrl(value: Json | undefined, path: string) {
  const href = nonemptyText(value, path);
  const url = URL.parse(href);
  const plain = url && !url.username && !url.password && !href.includes("?") && !href.includes("#");
  if (!plain || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error("Expected an http or https URL without credentials, query or fragment at " + path);
  }
  return url;
}
