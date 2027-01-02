import { expect, it } from "vitest";

import type { ApiDocument } from "@quasit/api";

import { parametersOf } from "../../src/request/schema.js";

/** A document whose one operation has this parameter, or whose path has it for all of its operations. */
function documentWith(parameter: object, isShared = false) {
  const declared = { parameters: [parameter] };
  const get = { operationId: "readOne", responses: {}, ...(!isShared && declared) };
  const schemas = { Id: { type: "string" }, Count: { type: "integer" } };
  return { paths: { "/one": { get, ...(isShared && declared) } }, components: { schemas } } as unknown as ApiDocument;
}

const id = { name: "id", in: "query", schema: { $ref: "#/components/schemas/Id" } };

it("takes a parameter that refers to a schema of text", () => {
  expect(parametersOf(documentWith(id), "readOne")).toEqual([id]);
});

it.each([
  ["a reference", documentWith({ $ref: "#/components/parameters/Id" })],
  ["in a header", documentWith({ ...id, in: "header" })],
  ["a boolean", documentWith({ ...id, schema: { type: "boolean" } })],
  ["an integer by reference", documentWith({ ...id, schema: { $ref: "#/components/schemas/Count" } })],
  ["shared by its path", documentWith(id, true)],
])("throws for a parameter that is %s", (_, document) => {
  expect(() => parametersOf(document, "readOne")).toThrow("has a form that is not read");
});
