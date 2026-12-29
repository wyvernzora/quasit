import type { ErrorObject, ValidateFunction } from "ajv/dist/2020.js";

/**
 * Where a value failed, up to the first segment that is neither a name the document declares nor an array's index:
 * that one is a key the request chose, such as a secret's name, and is not repeated.
 */
function named(instancePath: string, value: unknown, names: ReadonlySet<string>) {
  const kept: string[] = [];
  let node = value;
  for (const segment of instancePath.split("/").slice(1)) {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(node) ? !/^\d+$/.test(key) : kept.length > 0 && !names.has(key)) {
      break;
    }
    kept.push(segment);
    node = (node as Record<string, unknown>)[key];
  }
  return kept.join("/");
}

export interface Refused {
  readonly message: string;
  readonly error: ErrorObject | undefined;
}

/**
 * The refusal of a value the validator does not accept, or undefined when it accepts it: where the value failed and
 * the rule it broke, as Ajv words the rule. Ajv's own message quotes the schema's limits and names, never the value;
 * `params`, which holds an unknown key, is never read here. The error itself is for a route whose answer names more.
 */
export function refusal(validate: ValidateFunction, value: unknown, names: ReadonlySet<string>): Refused | undefined {
  if (validate(value)) {
    return undefined;
  }
  const [error] = validate.errors ?? [];
  const words = error ? [named(error.instancePath, value, names), error.message ?? error.keyword] : [];
  return { message: words.filter(Boolean).join(" "), error };
}
