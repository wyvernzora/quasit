import type { Context } from "hono";

import type { ApiParameter } from "@quasit/api";

/** A request's path and query parameters, each as its schema's type. */
export interface CheckedParameters {
  readonly path: Readonly<Record<string, unknown>>;
  readonly query: Readonly<Record<string, unknown>>;
}

const integer = /^-?(0|[1-9]\d*)$/;

/**
 * An integer that is written plainly, such as `12` or `-3`, and can be held exactly. Anything else stays text, which
 * the schema then refuses: `1e3`, `0x10` and ` 5` are no integers here.
 */
const integerOf = (text: string) => (integer.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text);

/**
 * The request's path and query parameters that the operation declares, each as its schema's type. A query parameter
 * given more than once is all its values as text, which the schema of a single value refuses.
 */
export function parameterValues(c: Context, parameters: readonly ApiParameter[]): CheckedParameters {
  const path: Record<string, unknown> = {};
  const query: Record<string, unknown> = {};
  for (const { name, in: place, schema } of parameters) {
    const values = place === "query" ? c.req.queries(name) : [c.req.param(name)];
    const [first, ...rest] = values ?? [];
    if (first === undefined) {
      continue;
    }
    const value = schema.type === "integer" ? integerOf(first) : first;
    (place === "query" ? query : path)[name] = rest.length === 0 ? value : values;
  }
  return { path, query };
}
