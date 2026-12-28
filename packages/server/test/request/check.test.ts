import { Hono } from "hono";
import { expect, test } from "vitest";

import { type ApiDocument, apiDocument } from "@quasit/api";

import { requestChecks } from "../../src/request/check.js";
import { checkedParameters } from "../../src/request/values.js";

/** One operation with path and query parameters and a body, whose `secrets` is a map keyed by data. */
const document = {
  openapi: "3.1.1",
  info: { title: "Test", version: "0" },
  paths: {
    "/things/{id}": {
      put: {
        operationId: "replaceThing",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z]+$" } },
          { name: "mode", in: "query", schema: { type: "string", enum: ["fast", "slow"] } },
          { name: "tag", in: "query", required: true, schema: { type: "string", minLength: 1 } },
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/Thing" } } },
        },
        responses: {},
      },
    },
  },
  components: {
    schemas: {
      Thing: {
        type: "object",
        additionalProperties: false,
        required: ["version"],
        properties: {
          version: { type: "integer", minimum: 0 },
          secrets: { type: "object", additionalProperties: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as unknown as ApiDocument;

const checked = requestChecks(document);

function app() {
  return new Hono().put("/things/:id", checked("replaceThing"), c => c.json({ ok: true }));
}

async function put(path: string, body: string) {
  const response = await app().request(path, { method: "PUT", body, headers: { "content-type": "application/json" } });
  return [response.status, await response.json()];
}

const invalid = (message: string) => [400, { code: "invalid", message }];

test("a request the operation's schemas accept reaches the route", async () => {
  expect(await put("/things/abc?tag=t&mode=fast", '{"version":3,"secrets":{"token-name":"v"}}')).toEqual([
    200,
    { ok: true },
  ]);
});

test("a value that breaks a rule is refused with its path and the rule", async () => {
  expect(await put("/things/abc?tag=t", '{"version":-1}')).toEqual(invalid("body/version must be >= 0"));
  expect(await put("/things/abc?tag=t", "[]")).toEqual(invalid("body must be object"));
  expect(await put("/things/abc?tag=t", "{not json")).toEqual(invalid("body must be object"));
  expect(await put("/things/abc?tag=t", "{}")).toEqual(invalid("body must have required property 'version'"));
});

test("path and query parameters are checked by their own schemas", async () => {
  const body = '{"version":1}';
  expect(await put("/things/ABC?tag=t", body)).toEqual(invalid('path/id must match pattern "^[a-z]+$"'));
  expect(await put("/things/abc?tag=t&mode=medium", body)).toEqual(
    invalid("query/mode must be equal to one of the allowed values"),
  );
  expect(await put("/things/abc", body)).toEqual(invalid("query must have required property 'tag'"));
  expect(await put("/things/abc?tag=", body)).toEqual(invalid("query/tag must NOT have fewer than 1 characters"));
  expect(await put("/things/abc?tag=a&tag=b", body)).toEqual(invalid("query/tag must be string"));
  expect(await put("/things/abc?tag=t&other=x&other=y", body)).toEqual([200, { ok: true }]);
});

test("no refusal quotes an unknown key's name or an offending value", async () => {
  const name = "planted-key-7f3a";
  const value = "planted-value-9c1e";
  const refusals = [
    await put("/things/abc?tag=t", JSON.stringify({ version: 1, [name]: value })),
    await put("/things/abc?tag=t", JSON.stringify({ version: value })),
    await put(`/things/abc?tag=t&mode=${value}`, '{"version":1}'),
    await put(`/things/${value}?tag=t`, '{"version":1}'),
  ];
  expect(refusals.map(([status]) => status)).toEqual([400, 400, 400, 400]);
  expect(refusals[0]).toEqual(invalid("body must NOT have additional properties"));
  const text = JSON.stringify(refusals);
  expect(text).not.toContain(name);
  expect(text).not.toContain("planted");
});

test("a refusal names what the document names and array indexes, never a key the request chose", async () => {
  const name = "planted-secret-name";
  const refused = await put("/things/abc?tag=t", JSON.stringify({ version: 1, secrets: { [name]: 5 } }));
  expect(refused).toEqual(invalid("body/secrets must be string"));
  expect(JSON.stringify(refused)).not.toContain(name);
  expect(await put("/things/abc?tag=t", '{"version":1,"tags":["a",5]}')).toEqual(invalid("body/tags/1 must be string"));
});

test("a refusal's message is given to the route's reporter, and nothing is given for a request let through", async () => {
  const reported: string[] = [];
  const app = new Hono().put(
    "/things/:id",
    checked("replaceThing", message => reported.push(message)),
    c => c.json({ ok: true }),
  );
  const headers = { "content-type": "application/json" };
  await app.request("/things/abc?tag=t", { method: "PUT", body: '{"version":-1}', headers });
  await app.request("/things/abc?tag=t", { method: "PUT", body: '{"version":1}', headers });
  expect(reported).toEqual(["body/version must be >= 0"]);
});

test("an operation the document does not have fails when its middleware is made", () => {
  expect(() => checked("replaceNothing")).toThrow("No operation replaceNothing in the API document");
});

/** A document whose one operation, `op`, answers `method /items/{id}`, with what `item` adds to its path item. */
function documentOf(method: string, operation: object, item: object = {}, components: object = {}) {
  const paths = { "/items/{id}": { ...item, [method]: { operationId: "op", responses: {}, ...operation } } };
  return { openapi: "3.1.1", info: { title: "Test", version: "0" }, paths, components } as unknown as ApiDocument;
}

/** The status and answer of a request to `op` in the document, with a JSON body when one is given. */
async function call(document: ApiDocument, method: string, url: string, body?: string) {
  const app = new Hono().on(method.toUpperCase(), "/items/:id", requestChecks(document)("op"), c => c.json({}));
  const headers = { "content-type": "application/json" };
  const response = await app.request(url, {
    method: method.toUpperCase(),
    ...(body !== undefined && { body, headers }),
  });
  return [response.status, await response.json()];
}

test("the annotations OpenAPI adds to a schema are held without being read", async () => {
  const annotated = {
    type: "string",
    example: "a",
    xml: { name: "tag" },
    externalDocs: { url: "https://example.com" },
  };
  const parameters = [{ name: "tag", in: "query", schema: annotated }];
  expect(await call(documentOf("get", { parameters }), "get", "/items/x?tag=a")).toEqual([200, {}]);
});

test("a body under a discriminator is checked by the schema its tag names, and refused by that schema's rule", async () => {
  const kind = (name: string, member: string) => ({
    type: "object",
    additionalProperties: false,
    required: ["kind", member],
    properties: { kind: { const: name }, [member]: { type: "string" } },
  });
  const schema = {
    type: "object",
    oneOf: [kind("a", "first"), kind("b", "second")],
    discriminator: { propertyName: "kind" },
  };
  const document = documentOf("post", { requestBody: { required: true, content: { "application/json": { schema } } } });
  expect(await call(document, "post", "/items/x", '{"kind":"b","second":"x"}')).toEqual([200, {}]);
  expect(await call(document, "post", "/items/x", '{"kind":"b","second":5}')).toEqual(
    invalid("body/second must be string"),
  );
  expect(await call(document, "post", "/items/x", '{"kind":"c"}')).toEqual(
    invalid('body value of tag "kind" must be in oneOf'),
  );
});

test("a parameter declared by reference is checked by the schema it refers to", async () => {
  const parameters = {
    Id: { name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z]+$" } },
    Mode: { name: "mode", in: "query", required: true, schema: { type: "string", enum: ["a", "b"] } },
  };
  const refs = [{ $ref: "#/components/parameters/Id" }, { $ref: "#/components/parameters/Mode" }];
  const document = documentOf("get", { parameters: refs }, {}, { parameters });
  expect(await call(document, "get", "/items/abc?mode=a")).toEqual([200, {}]);
  expect(await call(document, "get", "/items/abc?mode=c")).toEqual(
    invalid("query/mode must be equal to one of the allowed values"),
  );
  expect(await call(document, "get", "/items/abc")).toEqual(invalid("query must have required property 'mode'"));
  expect(await call(document, "get", "/items/ABC?mode=a")).toEqual(invalid('path/id must match pattern "^[a-z]+$"'));
});

test("the path item's parameters are checked, and an operation's own of the same name and place wins", async () => {
  const shared = [
    { name: "tag", in: "query", required: true, schema: { type: "string" } },
    { name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z]+$" } },
  ];
  const own = [{ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[0-9]+$" } }];
  const document = documentOf("get", { parameters: own }, { parameters: shared });
  expect(await call(document, "get", "/items/123?tag=x")).toEqual([200, {}]);
  expect(await call(document, "get", "/items/123")).toEqual(invalid("query must have required property 'tag'"));
  expect(await call(document, "get", "/items/abc?tag=x")).toEqual(invalid('path/id must match pattern "^[0-9]+$"'));
});

test("readRun's runId, declared by reference, is held to the schema the reference leads to", async () => {
  type Copy = ApiDocument & { components: { parameters: { RunId: { schema: object } } } };
  const copy = structuredClone(apiDocument) as Copy;
  copy.components.parameters.RunId.schema = { type: "string", pattern: "^[0-9a-f-]+$" };
  const app = new Hono().get("/runs/:runId", requestChecks(copy)("readRun"), c => c.json({}));
  const response = await app.request("/runs/NOT-A-RUN");
  expect([response.status, await response.json()]).toEqual(invalid('path/runId must match pattern "^[0-9a-f-]+$"'));
});

test("a parameter's value is read as the type its schema declares when it is written plainly", async () => {
  const parameters = [
    { name: "limit", in: "query", schema: { type: "integer", minimum: 1 } },
    { name: "ratio", in: "query", schema: { type: "number" } },
    { name: "flag", in: "query", schema: { type: "boolean" } },
  ];
  const document = documentOf("get", { parameters });
  expect(await call(document, "get", "/items/x?limit=5&ratio=-1.5&flag=true")).toEqual([200, {}]);
  expect(await call(document, "get", "/items/x?limit=0")).toEqual(invalid("query/limit must be >= 1"));
  const notInteger = ["x", "", "5.0", "5.5", "1e1", "0x10", "0b11", "%205", "5%20", "%2B5", "05", "Infinity"];
  for (const text of [...notInteger, "99999999999999999999"]) {
    expect([text, await call(document, "get", "/items/x?limit=" + text)]).toEqual([
      text,
      invalid("query/limit must be integer"),
    ]);
  }
  for (const text of ["1e3", ".5", "5.", "NaN", "-Infinity", "0x1"]) {
    expect([text, await call(document, "get", "/items/x?ratio=" + text)]).toEqual([
      text,
      invalid("query/ratio must be number"),
    ]);
  }
  for (const text of ["1", "TRUE", "yes", ""]) {
    expect([text, await call(document, "get", "/items/x?flag=" + text)]).toEqual([
      text,
      invalid("query/flag must be boolean"),
    ]);
  }
});

test("the route reads the parameters the check accepted, each as its schema's type", async () => {
  const parameters = [
    { name: "id", in: "path", required: true, schema: { type: "integer" } },
    { name: "limit", in: "query", schema: { type: "integer" } },
    { name: "flag", in: "query", schema: { type: "boolean" } },
    { name: "tag", in: "query", schema: { type: "string" } },
  ];
  const checks = requestChecks(documentOf("get", { parameters }))("op");
  const app = new Hono().get("/items/:id", checks, c => c.json(checkedParameters(c)));
  const response = await app.request("/items/7?limit=12&flag=false&tag=5&other=x");
  expect(await response.json()).toEqual({ path: { id: 7 }, query: { limit: 12, flag: false, tag: "5" } });
});

test("a path parameter is read as its schema's type too, and text stays text", async () => {
  const parameters = [
    { name: "id", in: "path", required: true, schema: { type: "integer" } },
    { name: "tag", in: "query", schema: { type: "string", enum: ["5", "true"] } },
  ];
  const document = documentOf("get", { parameters });
  expect(await call(document, "get", "/items/7?tag=5")).toEqual([200, {}]);
  expect(await call(document, "get", "/items/7?tag=true")).toEqual([200, {}]);
  expect(await call(document, "get", "/items/0x7")).toEqual(invalid("path/id must be integer"));
});

test("a body's values are not read as another type", async () => {
  const schema = { type: "object", properties: { n: { type: "integer" } } };
  const document = documentOf("post", { requestBody: { required: true, content: { "application/json": { schema } } } });
  expect(await call(document, "post", "/items/x", '{"n":5}')).toEqual([200, {}]);
  expect(await call(document, "post", "/items/x", '{"n":"5"}')).toEqual(invalid("body/n must be integer"));
});

test("a body is left out only when the operation does not require one", async () => {
  const content = { "application/json": { schema: { type: "object" } } };
  const optional = documentOf("post", { requestBody: { content } });
  const required = documentOf("post", { requestBody: { required: true, content } });
  expect(await call(optional, "post", "/items/x")).toEqual([200, {}]);
  expect(await call(optional, "post", "/items/x", "[]")).toEqual(invalid("body must be object"));
  expect(await call(optional, "post", "/items/x", "{not json")).toEqual(invalid("body must be object"));
  expect(await call(required, "post", "/items/x")).toEqual(invalid("must have required property 'body'"));
});
