import type { Json } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";
import { bodyReaderLimits } from "../input/reader.js";
import { BodyRefusal } from "../input/refusal.js";
import { TokenCheck } from "../input/token-check.js";
import type { AuthoredField } from "../prepare/diagnostic.js";

/** Something in the draft that its author has to correct before it can run. It does not keep the draft from being saved. */
export interface SavedDiagnostic {
  readonly subject:
    | { readonly kind: "task"; readonly taskId: ObjectId; readonly field: AuthoredField }
    | { readonly kind: "case"; readonly caseId: string }
    | { readonly kind: "workspace" };
  readonly code: string;
  /** It quotes nothing of what was written. */
  readonly message: string;
  /** Where in the JSON of the field, as a JSON Pointer. */
  readonly pointer?: string;
  readonly line?: number;
  readonly column?: number;
}

const faults = {
  malformed: "This is not well-formed JSON",
  repeated_name: "This JSON repeats a name in one object",
  too_deep: "This JSON is nested too deeply",
  too_many_values: "This JSON has too many values",
  not_object: "This JSON is not an object",
} as const;

type Fault = keyof typeof faults;

const isFault = (reason: string): reason is Fault => Object.hasOwn(faults, reason);

/**
 * Holds the text to what a body is held to. A pass says nothing of whether the fields in it are the right ones. Any
 * error that is not of the text is thrown as it is.
 */
function faultOf(text: string): Fault | undefined {
  const tokens = new TokenCheck(bodyReaderLimits);
  try {
    tokens.write(text);
    tokens.end();
    const value = JSON.parse(text) as Json;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? undefined : "not_object";
  } catch (error) {
    if (error instanceof BodyRefusal) {
      return isFault(error.reason) ? error.reason : "malformed";
    }
    if (error instanceof SyntaxError) {
      return "malformed";
    }
    throw error;
  }
}

/** What is wrong with a field that has to be a JSON object, as far as its text alone tells. */
export function objectDiagnostics(subject: SavedDiagnostic["subject"], text: string): SavedDiagnostic[] {
  const code = faultOf(text);
  return code ? [{ subject, code, message: faults[code] }] : [];
}
