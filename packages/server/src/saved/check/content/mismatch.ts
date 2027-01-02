import type { compileSchema, JsonObject } from "@quasit/core";

import { boundedMessage, maxMessage } from "../../prepare/diagnostic.js";

/** Where a value breaks a schema, and how. */
export interface Mismatch {
  /** A JSON Pointer into the value, also to a member that is missing. */
  readonly pointer: string;
  /** What is wrong there, to be read after the name of it, such as `is missing`. It quotes no value. */
  readonly message: string;
}

const pointerTo = (parent: string, name: string) => `${parent}/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;

/** What a validator of a schema has against a value, or nothing. */
export function mismatchOf(isValid: ReturnType<typeof compileSchema>, value: JsonObject): Mismatch | undefined {
  if (isValid(value)) {
    return undefined;
  }
  // Of a value that fits none of several schemas, the last error says that. Those before it are of the schemas alone.
  const { instancePath = "", params = {}, message = "does not fit the schema" } = isValid.errors?.at(-1) ?? {};
  const {
    missingProperty: missing,
    additionalProperty: unknown,
    propertyName,
  } = params as Readonly<Record<string, unknown>>;
  if (typeof missing === "string") {
    return bounded({ pointer: pointerTo(instancePath, missing), message: "is missing" });
  }
  if (typeof unknown === "string") {
    return bounded({ pointer: pointerTo(instancePath, unknown), message: "is not in the schema" });
  }
  if (typeof propertyName === "string") {
    return bounded({
      pointer: pointerTo(instancePath, propertyName),
      message: "has a name that the schema does not allow",
    });
  }
  return bounded({ pointer: instancePath, message });
}

/** The names in a pointer and the pattern in a message can be as long as their authors made them. Cut, it is no pointer. */
const bounded = ({ pointer, message }: Mismatch): Mismatch =>
  pointer.length > maxMessage
    ? { pointer: "", message: "does not fit the schema" }
    : { pointer, message: boundedMessage(message) };
