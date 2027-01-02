import type { ApiDocument, ApiParameter, ApiSchema } from "@quasit/api";

/** The schema as one beside the document writes it, which the validator holds as `api`. */
const inDocument = (schema: ApiSchema) =>
  typeof schema.$ref === "string" ? { ...schema, $ref: "api" + schema.$ref } : schema;

/** Whether the schema is of text, also one of the document's own that it refers to. */
function isOfText({ components }: ApiDocument, { type, $ref }: ApiSchema) {
  const shared = components?.schemas as Readonly<Record<string, ApiSchema>> | undefined;
  return (typeof $ref === "string" ? shared?.[$ref.replace("#/components/schemas/", "")]?.type : type) === "string";
}

/** Whether it is a parameter as `parameterValues` reads one, and no reference. */
const isReadable = (document: ApiDocument, { in: place, schema }: ApiParameter) =>
  (place === "path" || place === "query") && (schema.type === "integer" || isOfText(document, schema));

/** The parameters of the operation with this ID. It throws for any that could not be read, or that its path declares. */
export function parametersOf(document: ApiDocument, operationId: string): readonly ApiParameter[] {
  const item = Object.values(document.paths).find(operations =>
    Object.values(operations).some(operation => operation.operationId === operationId),
  );
  const operation = Object.values(item ?? {}).find(each => each.operationId === operationId);
  if (!item || !operation) {
    throw new Error(`No operation ${operationId} in the API document`);
  }
  const { parameters = [] } = operation;
  if ("parameters" in item || !parameters.every(parameter => isReadable(document, parameter))) {
    throw new Error(`A parameter of ${operationId} has a form that is not read`);
  }
  return parameters;
}

/** The schema of the parameters in one place, path or query. */
function parametersIn(parameters: readonly ApiParameter[], place: string) {
  const there = parameters.filter(parameter => parameter.in === place);
  return {
    type: "object",
    properties: Object.fromEntries(there.map(({ name, schema }) => [name, inDocument(schema)])),
    required: there.filter(({ required }) => required).map(({ name }) => name),
  };
}

/** The schema of a request's path and query parameters, so a failure's path names the place. */
export function parametersSchema(parameters: readonly ApiParameter[]) {
  const properties = { path: parametersIn(parameters, "path"), query: parametersIn(parameters, "query") };
  return { type: "object", properties, required: Object.keys(properties) };
}
