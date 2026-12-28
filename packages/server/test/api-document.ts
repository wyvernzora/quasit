import { apiDocument, type ApiOperation } from "@quasit/api";

/** One documented operation: its method in upper case, its path as the document writes it and the operation. */
export interface Documented {
  readonly method: string;
  readonly path: string;
  readonly operation: ApiOperation;
}

/** Every operation the API document describes. */
export const documented: Documented[] = Object.entries(apiDocument.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => ({ method: method.toUpperCase(), path, operation })),
);

/** A Hono route path as the document writes it: `:name` and `:name{pattern}` both become `{name}`. */
export function documentPath(path: string) {
  return path.replace(/:(\w+)(\{[^}]*\})?/g, "{$1}");
}
