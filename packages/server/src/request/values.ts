import type { Context } from "hono";

import type { Found } from "./schema.js";

/** A request's path and query parameters as `checked` held them to the document, each as its schema's type. */
export interface CheckedParameters {
  readonly path: Readonly<Record<string, unknown>>;
  readonly query: Readonly<Record<string, unknown>>;
}

declare module "hono" {
  interface ContextVariableMap {
    checkedParameters: CheckedParameters;
  }
}

/**
 * The parameters `checked` accepted for this request, which a route reads in place of the request's text, so a number
 * or a flag is read once, as the document declares it.
 */
export function checkedParameters(c: Context): CheckedParameters {
  return c.get("checkedParameters");
}

const integer = /^-?(0|[1-9]\d*)$/;
const decimal = /^-?(0|[1-9]\d*)(\.\d+)?$/;

/**
 * A parameter's text as the type its schema declares, when it is that type written plainly, such as `12`, `-3`,
 * `1.5` or `true`. Anything else stays text, which the schema then refuses: `1e3`, `0x10`, ` 5` and `Infinity` are
 * no numbers here, and an integer is one only when it can be held exactly, so the value checked is the one `Number`
 * and `parseFloat` both give a route. A number is read as a double, as a JSON body's number is, so digits beyond
 * its precision are gone before the schema sees it.
 */
function typed(text: string, type: unknown) {
  if (type === "boolean" && (text === "true" || text === "false")) {
    return text === "true";
  }
  if (type === "integer" && integer.test(text) && Number.isSafeInteger(Number(text))) {
    return Number(text);
  }
  if (type === "number" && decimal.test(text)) {
    return Number(text);
  }
  return text;
}

/**
 * The request's path and query parameters that the operation declares, each as its schema's type. A query parameter
 * given more than once is all its values as text, which the schema of a single value refuses.
 */
export function parameterValues(c: Context, { parameters }: Found): CheckedParameters {
  const path: Record<string, unknown> = {};
  const query: Record<string, unknown> = {};
  for (const { name, in: place, schema } of parameters.map(({ parameter }) => parameter)) {
    const values = place === "query" ? c.req.queries(name) : place === "path" ? [c.req.param(name)] : undefined;
    const [first, ...rest] = values ?? [];
    if (first === undefined) {
      continue;
    }
    (place === "query" ? query : path)[name] = rest.length === 0 ? typed(first, schema.type) : values;
  }
  return { path, query };
}
