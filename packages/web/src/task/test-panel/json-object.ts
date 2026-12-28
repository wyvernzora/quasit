import { parsed } from "../../schema-form/values.js";

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON text that must hold an object, as a test's input and a mocked answer must, or why it is refused. */
export function jsonObject(text: string): { value: JsonObject } | { error: string } {
  const value = parsed(text);
  if (typeof value === "string") {
    return { error: value };
  }
  return isObject(value.value) ? { value: value.value } : { error: "Must be a JSON object." };
}
