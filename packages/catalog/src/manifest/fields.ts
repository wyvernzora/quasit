import { compileSchema, type Json, type JsonObject } from "@quasit/core";

export function knownFields(value: Json | undefined, path: string, allowed: string[]): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object at " + path);
  }
  for (const key of Object.keys(value)) {
    // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
    if (!allowed.includes(key)) {
      throw new Error("Unknown field in " + path);
    }
  }
  return value;
}

export function nonemptyText(value: Json | undefined, path: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Expected nonempty text at " + path);
  }
  return value;
}

export function taskName(value: Json | undefined, path: string) {
  const id = nonemptyText(value, path);
  if (id.split("/").some(part => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))) {
    throw new Error("Invalid name at " + path);
  }
  return id;
}

export function checkedSchema(value: Json | undefined, path: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a schema at " + path);
  }
  compileSchema(value, path);
  return value;
}
