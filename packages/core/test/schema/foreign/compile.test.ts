import http from "node:http";
import https from "node:https";

import { afterEach, expect, it, vi } from "vitest";

import { codes, compileForeignSchema, compileSchema, QuasitError, type Json, type JsonObject } from "@quasit/core";

const target = {
  type: "object",
  $defs: { id: { type: "integer", minimum: 1 } },
  properties: {
    target: { anyOf: [{ $ref: "#/$defs/id" }, { type: "string", pattern: "^ord-" }] },
    note: { type: "string", default: "none" },
  },
  required: ["target"],
  additionalProperties: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

// Assert a QuasitError with codes.invalid whose message contains the fragment, and return that message.
function rejects(compile: () => unknown, fragment = "") {
  let failure: unknown;
  try {
    compile();
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(QuasitError);
  expect(failure).toHaveProperty("code", codes.invalid);
  expect(failure).toHaveProperty("message", expect.stringContaining(fragment));
  return (failure as QuasitError).message;
}

it("compiles references and combinators that the strict subset rejects", () => {
  rejects(() => compileSchema(target), "Unsupported keyword at /$defs");
  const validate = compileForeignSchema(target);
  expect(validate({ target: 7 })).toBe(true);
  expect(validate({ target: "ord-7" })).toBe(true);
  for (const value of [{ target: 0 }, { target: "7" }, { target: 7, extra: true }, {}]) {
    expect(validate(value)).toBe(false);
  }
});

it("validates the original value without coercion, defaults or property removal", () => {
  const validate = compileForeignSchema({ ...target, properties: { ...target.properties, count: { type: "number" } } });
  for (const input of [{ target: 7, count: "1" }, { target: "7" }, { target: 7, extra: true }]) {
    const copy = structuredClone(input);
    expect(validate(input)).toBe(false);
    expect(input).toStrictEqual(copy);
  }
  const value = { target: 7 };
  expect(validate(value)).toBe(true);
  expect(value).toStrictEqual({ target: 7 });
  expect(validate(Object.create({ target: 7 }))).toBe(false);
});

it("treats format as an annotation", () => {
  const validate = compileForeignSchema({
    type: "object",
    properties: { email: { type: "string", format: "email" }, code: { type: "string", format: "vendor-code" } },
  });
  expect(validate({ email: "not an address", code: "anything" })).toBe(true);
  expect(validate({ email: 1 })).toBe(false);
});

it("selects draft-07 or 2020-12 from $schema and rejects other dialects", () => {
  const tuple = { type: "object", properties: { pair: { type: "array", prefixItems: [{ type: "string" }] } } };
  rejects(() => compileForeignSchema(tuple), "Unsupported keyword at /properties/pair/prefixItems");
  const modern = compileForeignSchema({ ...tuple, $schema: "https://json-schema.org/draft/2020-12/schema" });
  expect(modern({ pair: ["a", 1] })).toBe(true);
  expect(modern({ pair: [1] })).toBe(false);
  const legacy = { type: "object", properties: { pair: { type: "array", items: [{ type: "string" }] } } };
  expect(compileForeignSchema({ ...legacy, $schema: "http://json-schema.org/draft-07/schema#" })({ pair: [1] })).toBe(
    false,
  );
  rejects(() => compileForeignSchema({ ...legacy, $schema: "https://json-schema.org/draft/2020-12/schema" }));
  for (const $schema of [
    "http://json-schema.org/draft-04/schema#",
    "https://json-schema.org/draft/2019-09/schema",
    7,
  ]) {
    rejects(() => compileForeignSchema({ type: "object", $schema }), "Unsupported $schema at /$schema");
  }
});

it("rejects unknown and ignored keywords instead of dropping them", () => {
  const cases: JsonObject[] = [
    { type: "object", properties: { id: { type: "string", "x-internal": true } } },
    { type: "object", then: { required: ["id"] } },
    { type: "object", properties: { id: { type: "string", nullable: "yes" } } },
  ];
  for (const schema of cases) {
    rejects(() => compileForeignSchema(schema));
  }
});

it("rejects asynchronous schemas and prototype property names", () => {
  rejects(() => compileForeignSchema({ type: "object", $async: true }), "Unsupported keyword at /$async");
  const proto = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}') as JsonObject;
  rejects(() => compileForeignSchema(proto), "/properties/__proto__");
});

it("requires an object root", () => {
  for (const schema of [{ type: "string" }, { anyOf: [{ type: "object" }] }]) {
    rejects(() => compileForeignSchema(schema, "/input"), "Set /input/type to object.");
  }
});

it("applies the size limit", () => {
  rejects(
    () => compileForeignSchema({ type: "object", description: "a".repeat(32 * 1024) }),
    "Exceeded the 32 KiB schema limit.",
  );
});

// Each subschema is one level below the schema that contains it, whatever the keyword.
it.each([
  ["properties", (child: JsonObject) => ({ type: "object", properties: { child } })],
  ["anyOf", (child: JsonObject) => ({ anyOf: [child] })],
  ["allOf", (child: JsonObject) => ({ allOf: [{ type: "object" }, child] })],
  ["not", (child: JsonObject) => ({ not: child })],
  ["items", (child: JsonObject) => ({ type: "array", items: child })],
  ["tuple items", (child: JsonObject) => ({ type: "array", items: [child] })],
  ["$defs", (child: JsonObject) => ({ $defs: { child } })],
  ["definitions", (child: JsonObject) => ({ definitions: { child } })],
  ["dependencies", (child: JsonObject) => ({ dependencies: { child } })],
  ["if", (child: JsonObject) => ({ if: child, then: true })],
])("allows 12 nested levels through %s and rejects 13", (_keyword, wrap) => {
  let nested: JsonObject = { type: "string" };
  for (let depth = 0; depth < 11; depth++) {
    nested = wrap(nested);
  }
  const at12 = { type: "object", properties: { child: nested } };
  expect(() => compileForeignSchema(at12)).not.toThrow();
  rejects(
    () => compileForeignSchema({ type: "object", properties: { child: wrap(nested) } }),
    "Exceeded 12 nested levels at /properties/child",
  );
});

it("fails unresolvable and remote references without any I/O", () => {
  // Fail any attempted request locally so a regression cannot reach the network.
  const offline = () => {
    throw new Error("offline");
  };
  const spies = [
    vi.spyOn(globalThis, "fetch").mockImplementation(offline),
    ...[http, https].flatMap(module => [
      vi.spyOn(module, "get").mockImplementation(offline),
      vi.spyOn(module, "request").mockImplementation(offline),
    ]),
  ];
  for (const $ref of [
    "#/$defs/missing",
    "https://example.com/schemas/id.json",
    "id.json",
    "file:///etc/passwd",
    "http://json-schema.org/draft-07/schema#",
  ]) {
    rejects(
      () => compileForeignSchema({ type: "object", properties: { id: { $ref } } }),
      "Unresolvable reference at /properties/id/$ref",
    );
  }
  for (const spy of spies) {
    expect(spy).not.toHaveBeenCalled();
  }
});

it("rejects $id in both dialects, including a draft-07 anchor", () => {
  const definitions = { id: { type: "integer" } };
  const document = "https://example.com/schemas/order.json";
  const cases: [JsonObject, string][] = [
    [
      { $id: document, type: "object", definitions, properties: { id: { $ref: document + "#/definitions/id" } } },
      "/$id",
    ],
    [{ $schema: modern, $id: document, type: "object" }, "/$id"],
    [{ type: "object", definitions: { id: { $id: "#id", type: "integer" } } }, "/definitions/id/$id"],
    [{ type: "object", properties: { id: { $id: "id.json", type: "integer" } } }, "/properties/id/$id"],
    [{ $schema: modern, type: "object", $defs: { id: { $id: "id.json" } } }, "/$defs/id/$id"],
  ];
  for (const [schema, at] of cases) {
    rejects(() => compileForeignSchema(schema), "Unsupported keyword at " + at);
  }
});

it("bounds error messages", () => {
  const schema = { type: "object", properties: { id: { type: "string", ["x".repeat(4096)]: true } } };
  const message = rejects(() => compileForeignSchema(schema), "Unsupported keyword at /properties/id/x");
  expect(message.length).toBeLessThanOrEqual(600);
});

const modern = "https://json-schema.org/draft/2020-12/schema";

it("rejects dynamic and recursive references and anchors", () => {
  const defs = { id: { type: "integer" } };
  for (const [keyword, value] of [
    ["$dynamicRef", "#/$defs/id"],
    ["$dynamicRef", "#missing"],
    ["$dynamicAnchor", "node"],
    ["$recursiveRef", "#"],
    ["$recursiveAnchor", true],
  ] as const) {
    rejects(
      () =>
        compileForeignSchema({ $schema: modern, type: "object", $defs: defs, properties: { x: { [keyword]: value } } }),
      "Unsupported keyword at /properties/x/" + keyword,
    );
  }
});

it("resolves references only to inspected subschemas of the document", () => {
  let nested: JsonObject = { type: "string" };
  for (let depth = 0; depth < 14; depth++) {
    nested = { not: nested };
  }
  for (const [keyword, value, $ref] of [
    ["default", nested, "#/default"],
    ["const", nested, "#/const"],
    ["examples", [nested], "#/examples/0"],
    ["enum", [nested], "#/enum/0"],
    ["properties", { y: { type: "string" } }, "#/properties"],
  ] as [string, Json, string][]) {
    rejects(
      () => compileForeignSchema({ type: "object", [keyword]: value, properties: { x: { $ref } } }),
      "Unresolvable reference at /properties/x/$ref",
    );
  }
  const unused = { type: "object", $defs: { a: { $ref: "https://example.invalid/x.json" } } };
  rejects(() => compileForeignSchema(unused), "Unresolvable reference at /$defs/a/$ref");
  const local = compileForeignSchema({
    type: "object",
    definitions: { "a/b": { type: "integer" } },
    properties: { list: { type: "array", items: { type: "string" } }, n: { $ref: "#/definitions/a~1b" } },
    additionalProperties: { $ref: "#/properties/list/items" },
  });
  expect(local({ list: ["a"], n: 1, extra: "b" })).toBe(true);
  expect(local({ n: "1" })).toBe(false);
  expect(local({ extra: 1 })).toBe(false);
});

it("accepts only a JSON Pointer that every resolver reads the same way", () => {
  // Each definition accepts one constant, so a reference that names the wrong one fails the value.
  const names = [
    "a/b",
    "a~b",
    "a%b",
    "a~1b",
    "a%7E1b",
    "!$&'()*+,;=:@-._",
    "",
    "a b",
    "a\tb",
    "a\\b",
    "é",
    "a#b",
    "leaf",
  ];
  const definitions = Object.fromEntries(names.map(name => [name, { const: name }]));
  const check = ($ref: string) => compileForeignSchema({ type: "object", definitions, properties: { x: { $ref } } });
  for (const [$ref, name] of [
    ["#/definitions/a~1b", "a/b"],
    ["#/definitions/a%2Fb", "a/b"],
    ["#/definitions/a%2fb", "a/b"],
    ["#/definitions/a%7E1b", "a/b"],
    ["#/definitions/a~0b", "a~b"],
    ["#/definitions/a%7E0b", "a~b"],
    ["#/definitions/a%25b", "a%b"],
    ["#/definitions/a~01b", "a~1b"],
    ["#/definitions/a%257E1b", "a%7E1b"],
    ["#/definitions/!$&'()*+,;=:@-._", "!$&'()*+,;=:@-._"],
    ["#/definitions/", ""],
    ["#/definitions/a%20b", "a b"],
    ["#/definitions/a%09b", "a\tb"],
    ["#/definitions/%C3%A9", "é"],
  ] as const) {
    const validate = check($ref);
    expect(validate({ x: name }), $ref).toBe(true);
    expect(validate({ x: "other" }), $ref).toBe(false);
  }
  for (const $ref of [
    "#leaf",
    "#/definitions/a b",
    "#/definitions/a\tb",
    "#/definitions/a\nb",
    "#/definitions/a\u0000b",
    "#/definitions/a\\b",
    "#/definitions/é",
    "#/definitions/a#b",
    "#/definitions/a%",
    "#/definitions/a%zz",
    "#/definitions/%C3",
    '#/definitions/a"b',
    "#/",
    " #",
    "",
    "?#/definitions/leaf",
    "schema#/definitions/leaf",
  ]) {
    rejects(() => check($ref), "Unresolvable reference at /properties/x/$ref");
  }
});

it("enforces each dialect's vocabulary instead of Ajv's extensions", () => {
  const cases: [JsonObject, string][] = [
    [{ type: "object", properties: { x: { type: "integer", nullable: true } } }, "/properties/x/nullable"],
    [{ type: "object", nullable: true }, "/nullable"],
    [{ type: "object", properties: { x: { $schema: "bogus" } } }, "/properties/x/$schema"],
    [{ type: "object", properties: { x: { type: "string", deprecated: true } } }, "/properties/x/deprecated"],
    [{ type: "object", contentSchema: { type: "string" } }, "/contentSchema"],
    [{ $schema: modern, type: "object", $vocabulary: {} }, "/$vocabulary"],
  ];
  for (const [schema, at] of cases) {
    rejects(() => compileForeignSchema(schema), "Unsupported keyword at " + at);
  }
  const annotations = {
    title: "t",
    description: "d",
    $comment: "c",
    default: "x",
    examples: ["x"],
    readOnly: true,
    writeOnly: false,
    contentMediaType: "text/plain",
    contentEncoding: "base64",
    format: "vendor",
    type: "string",
  };
  expect(compileForeignSchema({ type: "object", properties: { x: annotations } })({ x: "a" })).toBe(true);
  const recent = { ...annotations, deprecated: true, contentSchema: { type: "string" } };
  expect(compileForeignSchema({ $schema: modern, type: "object", properties: { x: recent } })({ x: 1 })).toBe(false);
});

it("rejects uniqueItems unless every item has one scalar type", () => {
  // Pairwise comparison of these items blocks the event loop for seconds.
  const list = Array.from({ length: 20000 }, (_, index) => ({ index }));
  const array = (extra: JsonObject) => ({
    type: "object",
    properties: { list: { type: "array", uniqueItems: true, ...extra } },
  });
  for (const extra of [{}, { items: { type: "object" } }]) {
    rejects(
      () => compileForeignSchema(array(extra))({ list }),
      "Unsupported uniqueItems at /properties/list/uniqueItems",
    );
  }
  for (const extra of [{ items: { type: ["string", "number"] } }, { items: [{ type: "string" }] }, { items: {} }]) {
    rejects(() => compileForeignSchema(array(extra)), "Unsupported uniqueItems at /properties/list/uniqueItems");
  }
  const prefixed = { $schema: modern, ...array({ prefixItems: [{ type: "object" }], items: { type: "string" } }) };
  rejects(() => compileForeignSchema(prefixed), "Unsupported uniqueItems");
  for (const [type, item] of [
    ["string", "a"],
    ["number", 1.5],
    ["integer", 1],
    ["boolean", true],
  ] as const) {
    const validate = compileForeignSchema(array({ items: { type } }));
    expect(validate({ list: [item] })).toBe(true);
    expect(validate({ list: [item, item] })).toBe(false);
  }
  expect(() => compileForeignSchema(array({ items: { type: ["string"] } }))).not.toThrow();
});

// Each definition refers twice to the one before it, which doubles the work of validating against it.
function doubling(length: number) {
  const $defs: Record<string, JsonObject> = { d0: { type: "string" } };
  for (let index = 1; index <= length; index++) {
    const $ref = `#/$defs/d${String(index - 1)}`;
    $defs[`d${String(index)}`] = { allOf: [{ $ref }, { $ref }] };
  }
  return { type: "object", $defs, properties: { x: { $ref: `#/$defs/d${String(length)}` } } };
}

it("bounds how far references expand", () => {
  // The value under `x` is checked against 3 * 2^n - 2 subschemas once references are expanded.
  expect(compileForeignSchema(doubling(11))({ x: "a" })).toBe(true);
  rejects(() => compileForeignSchema(doubling(12)), "Exceeded 10000 subschemas expanded through references");
  rejects(() => compileForeignSchema(doubling(20))({ x: "a" }), "Exceeded 10000");
  const address = {
    type: "object",
    properties: Object.fromEntries("abcdefghij".split("").map(k => [k, { type: "string" }])),
  };
  const properties = Object.fromEntries(
    Array.from({ length: 300 }, (_, index) => [`p${String(index)}`, { $ref: "#/$defs/address" }]),
  );
  expect(() => compileForeignSchema({ type: "object", $defs: { address }, properties })).not.toThrow();
});

it("counts a definition where it is used, not where it is declared", () => {
  // Each definition refers once to the next, so nothing multiplies however long the chain is.
  const $defs: Record<string, JsonObject> = { d500: { type: "string" } };
  for (let index = 0; index < 500; index++) {
    $defs[`d${String(index)}`] = { $ref: `#/$defs/d${String(index + 1)}` };
  }
  const chain = compileForeignSchema({ type: "object", $defs, properties: { x: { $ref: "#/$defs/d0" } } });
  expect([chain({ x: "a" }), chain({ x: 1 })]).toEqual([true, false]);
});

it("rejects recursive references", () => {
  const through = (a: JsonObject, b?: JsonObject): JsonObject => ({
    type: "object",
    $defs: { a, ...(b && { b }) },
    properties: { x: { $ref: "#/$defs/a" } },
  });
  const self = { $ref: "#/$defs/a" };
  const recursive = "Recursive reference at /$defs/";
  rejects(() => compileForeignSchema(through({ allOf: [self] }))({ x: "a" }), recursive);
  rejects(() => compileForeignSchema(through({ not: self }))({ x: "a" }), recursive);
  rejects(() => compileForeignSchema(through({ if: { type: "string" }, then: self }))({ x: "a" }), recursive);
  rejects(() => compileForeignSchema(through({ dependencies: { k: self } }))({ x: { k: 1 } }), recursive);
  rejects(() => compileForeignSchema(through({ $ref: "#/$defs/b" }, { anyOf: [self] })), recursive);
  // An unused definition is rejected too, so a later reference cannot reach it.
  rejects(() => compileForeignSchema({ type: "object", $defs: { a: { oneOf: [self] } } }), recursive);
  // Recursion through a property, an item or a property name is rejected as well.
  const tree = { type: "object", properties: { kids: { type: "array", items: self } } };
  rejects(() => compileForeignSchema(through(tree))({ x: { kids: [{ kids: [] }] } }), recursive);
  rejects(() => compileForeignSchema(through({ propertyNames: self }))({ x: { k: 1 } }), recursive);
});

it.each([
  ["properties", { properties: { k: { $ref: "#" } } }],
  ["patternProperties", { patternProperties: { "^k": { $ref: "#" } } }],
  ["additionalProperties", { additionalProperties: { $ref: "#" } }],
  ["propertyNames", { propertyNames: { $ref: "#" } }],
  ["dependencies", { dependencies: { k: { $ref: "#" } } }],
  ["items", { items: { $ref: "#" } }],
  ["tuple items", { items: [{ $ref: "#" }] }],
  ["additionalItems", { items: [true], additionalItems: { $ref: "#" } }],
  ["contains", { contains: { $ref: "#" } }],
  ["allOf", { allOf: [{ $ref: "#" }] }],
  ["anyOf", { anyOf: [{ $ref: "#" }] }],
  ["oneOf", { oneOf: [{ $ref: "#" }] }],
  ["not", { not: { $ref: "#" } }],
  ["if", { if: { $ref: "#" }, then: true }],
  ["then", { if: true, then: { $ref: "#" } }],
  ["else", { if: true, else: { $ref: "#" } }],
  ["definitions", { definitions: { k: { $ref: "#" } } }],
  ["$defs", { $defs: { k: { $ref: "#" } } }],
  ["$ref", { $ref: "#" }],
  ["2020-12 items", { $schema: modern, items: { $ref: "#" } }],
  ["prefixItems", { $schema: modern, prefixItems: [{ $ref: "#" }] }],
  ["dependentSchemas", { $schema: modern, dependentSchemas: { k: { $ref: "#" } } }],
  ["contentSchema", { $schema: modern, contentSchema: { $ref: "#" } }],
] as [string, JsonObject][])("rejects a schema that refers to itself through %s", (_keyword, schema) => {
  rejects(() => compileForeignSchema({ type: "object", ...schema }), "Recursive reference at /");
});

it("rejects recursion that the validator would repeat at each level of the value", () => {
  // Validating these against { x: { x: ... } } multiplies the work at each level of the value.
  const twice = { type: "object", allOf: [{ properties: { x: { $ref: "#" } } }, { properties: { x: { $ref: "#" } } }] };
  rejects(() => compileForeignSchema(twice), "Recursive reference at /allOf/0/properties/x/$ref");
  const either = {
    type: "object",
    anyOf: [{ properties: { x: { $ref: "#" } } }, { properties: { x: { $ref: "#" } } }],
  };
  rejects(() => compileForeignSchema(either), "Recursive reference at /anyOf/0/properties/x/$ref");
  const both = { type: "object", properties: { x: { $ref: "#" } }, patternProperties: { "^x$": { $ref: "#" } } };
  rejects(() => compileForeignSchema(both), "Recursive reference at /properties/x/$ref");
});

it("rejects a cycle or a doubling chain hidden behind keys that resolvers read differently", () => {
  // A resolver that strips the tab would see only the empty definition "ab".
  const hidden = {
    type: "object",
    allOf: [{ $ref: "#/definitions/a\tb" }],
    definitions: { ab: {}, "a\tb": { allOf: [{ $ref: "#" }] } },
  };
  rejects(() => compileForeignSchema(hidden), "Unresolvable reference at /allOf/0/$ref");
  const definitions: Record<string, JsonObject> = { "d\t30": {} };
  for (let index = 0; index < 30; index++) {
    const $ref = `#/definitions/d\t${String(index + 1)}`;
    definitions[`d\t${String(index)}`] = { allOf: [{ $ref }, { $ref }] };
  }
  const chain = { type: "object", definitions, allOf: [{ $ref: "#/definitions/d\t0" }] };
  rejects(() => compileForeignSchema(chain), "Unresolvable reference");
  // Escaped and percent-encoded names resolve, so a cycle or a chain behind them is still seen.
  for (const $ref of ["#/$defs/a~1b", "#/$defs/a%2Fb", "#/$defs/a%2fb", "#/$defs/a%7E1b", "#/$defs/a%7e1b"]) {
    const schema = { type: "object", $defs: { "a/b": { properties: { x: { $ref } } } }, allOf: [{ $ref }] };
    rejects(() => compileForeignSchema(schema), "Recursive reference at /");
  }
  const percent = { type: "object", $defs: { "a%b": { not: { $ref: "#/$defs/a%25b" } } } };
  rejects(() => compileForeignSchema(percent), "Recursive reference at /$defs/a%b/not/$ref");
  const $defs: Record<string, JsonObject> = { "d/30": {} };
  for (let index = 0; index < 30; index++) {
    const $ref = `#/$defs/d%2F${String(index + 1)}`;
    $defs[`d/${String(index)}`] = { allOf: [{ $ref }, { $ref: `#/$defs/d~1${String(index + 1)}` }] };
  }
  rejects(() => compileForeignSchema({ type: "object", $defs }), "Exceeded 10000 subschemas");
});

it("compiles a Pydantic-style schema", () => {
  const validate = compileForeignSchema({
    $defs: {
      Address: {
        properties: {
          street: { title: "Street", type: "string" },
          zip: { anyOf: [{ type: "string", pattern: "^[0-9]{5}$" }, { type: "null" }], default: null, title: "Zip" },
        },
        required: ["street"],
        title: "Address",
        type: "object",
      },
      Status: { enum: ["open", "closed"], title: "Status", type: "string" },
    },
    properties: {
      name: { title: "Name", type: "string", minLength: 1 },
      status: { $ref: "#/$defs/Status", default: "open" },
      home: { $ref: "#/$defs/Address" },
      work: { anyOf: [{ $ref: "#/$defs/Address" }, { type: "null" }], default: null },
      previous: { items: { $ref: "#/$defs/Address" }, title: "Previous", type: "array" },
      tags: { additionalProperties: { type: "integer" }, title: "Tags", type: "object" },
    },
    required: ["name", "home"],
    title: "CreateContact",
    type: "object",
  });
  const home = { street: "Main", zip: "12345" };
  expect(validate({ name: "a", home, work: null, previous: [home, { street: "Side" }], tags: { a: 1 } })).toBe(true);
  for (const value of [
    { name: "a", home: { street: "Main", zip: "1" } },
    { name: "a", home, status: "pending" },
    { name: "a", home, work: { zip: null } },
    { name: "a", home, previous: [{}] },
  ]) {
    expect(validate(value)).toBe(false);
  }
});

it("compiles a zod-to-json-schema-style schema", () => {
  const validate = compileForeignSchema({
    $schema: "http://json-schema.org/draft-07/schema#",
    type: "object",
    properties: {
      billing: {
        type: "object",
        properties: { city: { type: "string" }, line: { type: "array", items: { type: "string" }, minItems: 1 } },
        required: ["city", "line"],
        additionalProperties: false,
      },
      shipping: { anyOf: [{ $ref: "#/properties/billing" }, { type: "null" }] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            quantity: { type: "integer", exclusiveMinimum: 0 },
            note: { type: ["string", "null"] },
            kind: {
              anyOf: [
                { type: "string", const: "physical" },
                { type: "string", const: "digital" },
              ],
            },
          },
          required: ["sku", "quantity", "kind"],
          additionalProperties: false,
        },
      },
      gift: { $ref: "#/properties/items/items" },
      email: { type: "string", format: "email" },
    },
    required: ["billing", "items"],
    additionalProperties: false,
  });
  const billing = { city: "A", line: ["1 Main"] };
  const item = { sku: "x", quantity: 1, note: null, kind: "digital" };
  expect(validate({ billing, shipping: null, items: [item], gift: item })).toBe(true);
  expect(validate({ billing, shipping: billing, items: [] })).toBe(true);
  for (const value of [
    { billing, items: [{ ...item, quantity: 0 }] },
    { billing, shipping: { city: "A" }, items: [] },
    { billing, items: [], gift: { ...item, kind: "other" } },
    { billing: { ...billing, extra: 1 }, items: [] },
  ]) {
    expect(validate(value)).toBe(false);
  }
});

it("rejects a prototype name as a key of any keyword that maps names", () => {
  const draft2020 = "https://json-schema.org/draft/2020-12/schema";
  for (const keyword of ["patternProperties", "dependencies", "definitions", "$defs", "dependentSchemas"]) {
    const schema = JSON.parse(`{"$schema":"${draft2020}","type":"object","${keyword}":{"__proto__":false}}`) as Json;
    rejects(() => compileForeignSchema(schema)({ a__proto__b: 1 }), `Unsupported property at /${keyword}/__proto__`);
  }
  const required = `{"$schema":"${draft2020}","type":"object","dependentRequired":{"__proto__":["a"]}}`;
  rejects(() => compileForeignSchema(JSON.parse(required) as Json), "Unsupported property at /dependentRequired");
});

it("finds every duplicate scalar, including a prototype name", () => {
  const list = (type: string): JsonObject => ({
    type: "object",
    properties: { list: { type: "array", items: { type }, uniqueItems: true } },
  });
  const strings = compileForeignSchema(list("string"));
  expect(strings({ list: ["__proto__", "constructor", "a"] })).toBe(true);
  for (const name of ["__proto__", "constructor", "a"]) {
    expect(strings({ list: [name, "b", name] })).toBe(false);
  }
  expect(compileForeignSchema(list("number"))({ list: [1, 2, 1.0] })).toBe(false);
  expect(compileForeignSchema(list("integer"))({ list: [0, -0] })).toBe(false);
  expect(compileForeignSchema(list("boolean"))({ list: [true, false] })).toBe(true);
  // An item of another type fails its own check, and uniqueness alone accepts it.
  expect(strings({ list: [{}, {}] })).toBe(false);
});

it("rejects unevaluatedItems, which the validator applies too loosely after contains", () => {
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: { list: { type: "array", contains: { type: "integer" }, unevaluatedItems: false } },
  };
  rejects(
    () => compileForeignSchema(schema)({ list: [1, "bad"] }),
    "Unsupported keyword at /properties/list/unevaluatedItems",
  );
});

it("rejects unevaluatedProperties, which the validator tracks through inherited names", () => {
  const draft2020 = "https://json-schema.org/draft/2020-12/schema";
  for (const applied of [{ patternProperties: { "^x": true } }, { anyOf: [{ properties: { x: true } }] }]) {
    const schema = { $schema: draft2020, type: "object", ...applied, unevaluatedProperties: false };
    rejects(() => compileForeignSchema(schema)({ constructor: 1 }), "Unsupported keyword at /unevaluatedProperties");
  }
});

it("accepts decimal multiples that binary division misses by a rounding error", () => {
  const multiple = (multipleOf: number) => compileForeignSchema({ type: "object", properties: { x: { multipleOf } } });
  const cents = multiple(0.01);
  const tenths = multiple(0.1);
  const whole = multiple(1);
  for (const x of [0.29, 0.57, 1.1, 19.99, 0]) {
    expect([x, cents({ x })]).toEqual([x, true]);
  }
  for (const x of [0.3, 0.7, 1234567.8]) {
    expect([x, tenths({ x })]).toEqual([x, true]);
  }
  for (const x of [0.295, 0.2901, 19.999]) {
    expect([x, cents({ x })]).toEqual([x, false]);
  }
  expect([tenths({ x: 0.35 }), whole({ x: 1.5 }), whole({ x: 3 })]).toEqual([false, false, true]);
});

it("compares const and enum values as JSON, whatever their keys are named", () => {
  const constant = compileForeignSchema({ type: "object", const: { toString: "a", valueOf: 1 } });
  expect(constant({ toString: "a", valueOf: 1 })).toBe(true);
  expect(constant({ toString: "b", valueOf: 1 })).toBe(false);
  const allowed: Json[] = [{}, [1, { a: null }], { a: [] }, 0, "a", null];
  const listed = compileForeignSchema({ type: "object", properties: { x: { enum: allowed } } });
  for (const x of allowed) {
    expect([x, listed({ x })]).toEqual([x, true]);
  }
  const others: Json[] = [{ toString: "a" }, { valueOf: 1 }, [1, { a: 1 }], [1], { a: {} }, [], "0", 1, false];
  for (const x of others) {
    expect([x, listed({ x })]).toEqual([x, false]);
  }
  expect(listed(JSON.parse('{"x":{"__proto__":1}}') as JsonObject)).toBe(false);
});

it("checks multipleOf in decimal, whatever the size of the value", () => {
  const multiple = (multipleOf: number) => compileForeignSchema({ type: "object", properties: { x: { multipleOf } } });
  const cases: [number, number[], number[]][] = [
    [0.01, [114532513.57, 1234567890.12, -19.99, 1e21, 0], [114532513.575, 1234567890.123, 1e-7]],
    [0.000001, [10000.000002, 3e-6], [10000.0000025, 3e-7]],
    [1, [2, -7, 1e21], [2.0000009, 2.0000001]],
    [1000, [5000, 1e21], [1000.0009, 1500]],
    [5, [10, 1e300], [10.000004]],
    [1e-7, [3e-7, 0.5], [3.5e-7, 1.5e-8]],
    [2.5, [7.5, -5], [5.1, 1.25]],
  ];
  for (const [step, multiples, others] of cases) {
    const valid = multiple(step);
    for (const x of multiples) {
      expect([step, x, valid({ x })]).toEqual([step, x, true]);
    }
    for (const x of others) {
      expect([step, x, valid({ x })]).toEqual([step, x, false]);
    }
  }
  const infinite = JSON.parse("1e400") as number;
  expect([multiple(1)({ x: infinite }), multiple(infinite)({ x: 4 })]).toEqual([false, false]);
});

it("checks keyword values in a draft-07 $defs entry, which the draft-07 meta-schema does not name", () => {
  const bad: Json[] = [{ enum: "x" }, { enum: [] }, { multipleOf: 0 }, { multipleOf: -2 }, { multipleOf: "1" }];
  for (const container of ["$defs", "definitions"]) {
    for (const v of [...bad, { minLength: -1 }, { properties: { y: { $defs: { z: { enum: 1 } } } } }]) {
      const schema = { type: "object", [container]: { v }, properties: { x: { $ref: `#/${container}/v` } } };
      expect(() => compileForeignSchema(schema), JSON.stringify(schema)).toThrow(QuasitError);
    }
  }
  const good = {
    type: "object",
    $defs: { v: { enum: ["a"], multipleOf: 2 } },
    properties: { x: { $ref: "#/$defs/v" } },
  };
  expect([compileForeignSchema(good)({ x: "a" }), compileForeignSchema(good)({ x: "b" })]).toEqual([true, false]);
});

it("says what const, enum and multipleOf expected, for a model to correct its arguments", () => {
  const properties = { a: { const: "x" }, b: { enum: ["x", "y"] }, c: { multipleOf: 0.01 } };
  const valid = compileForeignSchema({ type: "object", properties });
  const messages = (value: JsonObject) => (valid(value), valid.errors?.map(({ message }) => message));
  expect(messages({ a: "y" })).toEqual(["must be equal to constant"]);
  expect(messages({ b: "z" })).toEqual(["must be equal to one of the allowed values"]);
  expect(messages({ c: 0.005 })).toEqual(["must be multiple of 0.01"]);
});

it("accepts an enum of distinct objects whose keys name Object methods, wherever it sits", () => {
  const modern = "https://json-schema.org/draft/2020-12/schema";
  for (const key of ["valueOf", "toString"]) {
    const v = { enum: [{ [key]: 1 }, { [key]: 2 }] };
    const schemas: JsonObject[] = [
      { type: "object", properties: { x: v } },
      { type: "object", $defs: { v }, properties: { x: { $ref: "#/$defs/v" } } },
      { type: "object", definitions: { v }, properties: { x: { $ref: "#/definitions/v" } } },
      { $schema: modern, type: "object", $defs: { v }, properties: { x: { $ref: "#/$defs/v" } } },
    ];
    for (const schema of schemas) {
      const valid = compileForeignSchema(schema);
      expect([valid({ x: { [key]: 1 } }), valid({ x: { [key]: 3 } })], JSON.stringify(schema)).toEqual([true, false]);
    }
  }
});

it("still rejects a draft-07 enum, required or type list that repeats a value", () => {
  const repeats: Json[] = [
    { enum: [{ valueOf: 1 }, { valueOf: 1 }] },
    { enum: [{ a: [1, { b: null }] }, 2, { a: [1, { b: null }] }] },
    { enum: ["a", "b", "a"] },
    { required: ["a", "a"] },
    { type: ["string", "string"] },
  ];
  for (const v of repeats) {
    const schema = { type: "object", $defs: { v }, properties: { x: v, y: { $ref: "#/$defs/v" } } };
    rejects(() => compileForeignSchema(schema), "must NOT have duplicate items");
  }
  const unique = { type: "array", items: { type: "string" }, uniqueItems: true };
  const valid = compileForeignSchema({ type: "object", properties: { x: unique } });
  expect([valid({ x: ["a", "a"] }), valid.errors?.[0]?.message]).toEqual([false, "must NOT have duplicate items"]);
  expect(
    compileForeignSchema({ type: "object", properties: { x: { enum: [0, "0", null, false, [], {}, [0]] } } })({
      x: [],
    }),
  ).toBe(true);
});
