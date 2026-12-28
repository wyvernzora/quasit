import document from "./generated/openapi.json" with { type: "json" };

/** A JSON Schema as the document writes one. */
export type ApiSchema = Readonly<Record<string, unknown>>;

/** A parameter of an operation, in its path or its query. */
export interface ApiParameter {
  readonly name: string;
  readonly in: string;
  readonly required?: boolean;
  readonly schema: ApiSchema;
}

/** A reference to another part of the document, such as `#/components/parameters/RunId`. */
export interface ApiReference {
  readonly $ref: string;
}

/** The parts of an operation that code reads; the rest is for people and for tools that read the document. */
export interface ApiOperation {
  readonly operationId: string;
  readonly parameters?: readonly (ApiParameter | ApiReference)[];
  readonly requestBody?: {
    readonly required?: boolean;
    readonly content: Readonly<Record<string, { readonly schema: ApiSchema }>>;
  };
  readonly responses: Readonly<Record<string, unknown>>;
}

/** The API document, with each path's operations by their lower-case method. */
export interface ApiDocument {
  readonly openapi: string;
  readonly paths: Readonly<Record<string, Readonly<Record<string, ApiOperation>>>>;
  readonly components?: Readonly<Record<string, unknown>>;
}

/**
 * The API document, parsed from `openapi.yaml` when it is generated, so nothing parses YAML at run time. It is the
 * source the server is held to.
 */
export const apiDocument = document as unknown as ApiDocument;
