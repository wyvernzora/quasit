import type { ApiDocument, ApiOperation, ApiParameter, ApiReference } from "@quasit/api";

const escape = (segment: string) => segment.replaceAll("~", "~0").replaceAll("/", "~1");
const unescape = (segment: string) => segment.replaceAll("~1", "/").replaceAll("~0", "~");

/** A reference to the schema at these segments of the document, which the validator holds as `api`. */
const reference = (segments: string[]) => ({ $ref: "api#" + segments.map(segment => "/" + escape(segment)).join("") });

/** A parameter and where it is written in the document, which is where a reference to it leads. */
interface Located {
  readonly parameter: ApiParameter;
  readonly at: string[];
}

/** The parameter an entry declares, followed through a reference such as `#/components/parameters/RunId`. */
function resolve(document: ApiDocument, entry: ApiParameter | ApiReference, at: string[]): Located {
  if (!("$ref" in entry)) return { parameter: entry, at };
  const target = entry.$ref.replace(/^#\//, "").split("/").map(unescape);
  const value = target.reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], document);
  if (value === undefined) throw new Error(`No ${entry.$ref} in the API document`);
  return resolve(document, value as ApiParameter | ApiReference, target);
}

/** An operation, where it sits in the document, and its parameters with the ones its path declares for all. */
export interface Found {
  readonly operation: ApiOperation;
  readonly at: string[];
  readonly parameters: Located[];
}

type Entries = readonly (ApiParameter | ApiReference)[] | undefined;

/** The parameters a list declares, the list written at `at`. */
const located = (document: ApiDocument, entries: Entries, at: string[]) =>
  (entries ?? []).map((entry, index) => resolve(document, entry, [...at, "parameters", String(index)]));

/** The operation's own parameters, and its path's that it does not declare again in the same place. */
function parametersOf(document: ApiDocument, path: string, method: string) {
  const item = document.paths[path] ?? {};
  const own = located(document, item[method]?.parameters, ["paths", path, method]);
  // The document's type lists a path's operations; the parameters they share sit beside them.
  const shared = located(document, (item as { readonly parameters?: Entries }).parameters, ["paths", path]);
  const same = (one: ApiParameter) => (other: Located) =>
    other.parameter.name === one.name && other.parameter.in === one.in;
  return [...shared.filter(({ parameter }) => !own.some(same(parameter))), ...own];
}

/** The operation with this ID. */
export function find(document: ApiDocument, operationId: string): Found {
  for (const [path, item] of Object.entries(document.paths))
    for (const [method, operation] of Object.entries(item))
      if (operation.operationId === operationId)
        return { operation, at: ["paths", path, method], parameters: parametersOf(document, path, method) };
  throw new Error(`No operation ${operationId} in the API document`);
}

/** The schema of an operation's parameters in one place, path or query, each a reference into the document. */
function parametersIn({ parameters }: Found, place: string) {
  const properties: Record<string, object> = {};
  const required: string[] = [];
  for (const { parameter, at } of parameters) {
    if (parameter.in !== place) continue;
    properties[parameter.name] = reference([...at, "schema"]);
    if (parameter.required === true) required.push(parameter.name);
  }
  return { type: "object", properties, required };
}

/** The schema of a request's path and query parameters, so a failure's path names the place. */
export function parametersSchema(found: Found) {
  const properties = { path: parametersIn(found, "path"), query: parametersIn(found, "query") };
  return { type: "object", properties, required: Object.keys(properties) };
}

/** The schema of a request's JSON body under `body`, which may be left out unless it is required, if it has one. */
export function bodySchema({ operation, at }: Found) {
  if (!operation.requestBody?.content["application/json"]) return undefined;
  const body = reference([...at, "requestBody", "content", "application/json", "schema"]);
  return { type: "object", properties: { body }, required: operation.requestBody.required === true ? ["body"] : [] };
}

/** Every name the document declares: each parameter's name and each key of a schema's `properties`. */
export function declaredNames(document: ApiDocument) {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const { properties, name, in: place } = node as Record<string, unknown>;
    if (typeof properties === "object" && properties !== null)
      for (const key of Object.keys(properties)) names.add(key);
    if (typeof name === "string" && typeof place === "string") names.add(name);
    Object.values(node).forEach(visit);
  };
  visit(document);
  return names;
}
