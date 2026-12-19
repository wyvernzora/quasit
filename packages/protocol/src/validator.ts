import { Ajv } from "ajv";

import { codes, QuasitError } from "./errors.js";
import { documents, requests } from "./wire.generated.js";

// Only the trusted protocol schemas may apply defaults. The runtime compiles
// client-supplied tool and output schemas separately, without mutation.
const ajv = new Ajv({ strict: true, ownProperties: true, useDefaults: true });
for (const [file, schema] of Object.entries(documents)) {
  ajv.addSchema({ ...schema, $id: "/" + file });
}

export interface Validator<T> {
  parse(input: unknown): T;
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: QuasitError };
}

/**
 * Compile a reference into the trusted wire schemas. Validation may apply
 * protocol defaults. Client-supplied schemas use a separate, non-mutating compiler.
 */
export function validator<T>(ref: string): Validator<T> {
  const validate = ajv.compile<T>({ $ref: "/" + ref });
  const safeParse: Validator<T>["safeParse"] = input => {
    // Isolate the session's default tools array from the caller's object.
    const data =
      ref === requests["session/new"] && input !== null && typeof input === "object" && !Array.isArray(input)
        ? { ...input }
        : input;
    if (validate(data)) return { success: true, data };
    return { success: false, error: new QuasitError(codes.invalid, "Invalid protocol message") };
  };
  return {
    safeParse,
    parse(input) {
      const result = safeParse(input);
      if (!result.success) throw result.error;
      return result.data;
    },
  };
}

export function registry<T>(refs: Record<keyof T, string>) {
  return Object.fromEntries(Object.entries<string>(refs).map(([name, ref]) => [name, validator(ref)])) as {
    [K in keyof T]: Validator<T[K]>;
  };
}
